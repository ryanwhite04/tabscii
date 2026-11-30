import TabString from './string.js';
import { audio, keyToNote } from './audio.js';
import { PlaybackClock } from './transport.js';

// Preserve the parser's MIDI interface with a native Web Audio implementation.
let scheduledTime;
globalThis.MIDI = { keyToNote, noteOn: (channel, note, velocity) => audio.noteOn(channel, note, velocity, scheduledTime) };

const $ = id => document.getElementById(id);
const editor = ace.edit('editor');
editor.setOptions({ fontSize: 16, showPrintMargin: false, useSoftTabs: true,
  wrap: false, highlightActiveLine: true, scrollPastEnd: 0.4 });
editor.setTheme('ace/theme/chrome');
editor.session.setUseWorker(false);
editor.session.setMode('ace/mode/text');
const Range = ace.require('ace/range').Range;
// Use Ace's public event/selection APIs rather than replacing its mouse handlers.
editor.on('mousedown', event => {
  const pointer = event.domEvent;
  if (event.getButton() !== 0 || pointer.ctrlKey || pointer.metaKey || pointer.shiftKey ||
    pointer.detail > 1 || pointer.sourceCapabilities?.firesTouchEvents || pointer.type !== 'mousedown') return;
  event.stop();
  stop();
  editor.focus();
  const textSelection = pointer.altKey;
  const anchor = editor.renderer.pixelToScreenCoordinates(event.x, event.y);
  const documentAnchor = event.getDocumentPosition();
  let x = event.x;
  let y = event.y;
  let active = true;
  let animation;
  const update = () => {
    if (textSelection) {
      const cursor = editor.renderer.screenToTextCoordinates(x, y);
      const backwards = cursor.row < documentAnchor.row ||
        (cursor.row === documentAnchor.row && cursor.column < documentAnchor.column);
      const range = backwards ? Range.fromPoints(cursor, documentAnchor) : Range.fromPoints(documentAnchor, cursor);
      range.cursor = backwards ? range.start : range.end;
      editor.selection.toSingleRange(range);
    } else {
      const cursor = editor.renderer.pixelToScreenCoordinates(x, y);
      const ranges = editor.selection.rectangularRangeBlock(cursor, anchor, true);
      if (ranges.length) {
        editor.selection.toSingleRange(ranges[0]);
        for (const range of ranges.slice(1)) editor.selection.addRange(range);
      }
    }
    editor.renderer.scrollCursorIntoView();
  };
  const move = e => { x = e.clientX; y = e.clientY; };
  const end = e => {
    if (!active) return;
    active = false;
    if (e.type === 'mouseup') move(e);
    update();
    cancelAnimationFrame(animation);
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('mouseup', end, true);
    window.removeEventListener('blur', end);
    const count = editor.selection.getAllRanges().length;
    status(textSelection ? 'Text selected. Release Alt for multiple cursors.' :
      `${count} ${count === 1 ? 'cursor' : 'cursors'} selected. Press Play to hear these strings.`);
  };
  const draw = () => { update(); if (active) animation = requestAnimationFrame(draw); };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', end, true);
  window.addEventListener('blur', end);
  draw();
}, true);
const sessions = new Map();
const DRAFT_PREFIX = 'tabscii:draft:';
const DEFAULT_FILE = 'tabscii/Heartbeats.txt';
let activeFile;
let loadVersion = 0;
let saveTimer;
let transport;
let playing = false;
let preparing = false;
let playVersion = 0;
let voices = [];
let startPositions = [];
let instrumentVersion = 0;
let instrumentLoading = false;
let visibleRow = -1;
let lastFrame;
let pausedFrame;

function status(message) { $('status').textContent = message; }
function storageRead(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function saveDraft() {
  clearTimeout(saveTimer);
  if (!activeFile) return;
  try {
    localStorage.setItem(DRAFT_PREFIX + activeFile, editor.getValue());
    localStorage.setItem('tabscii:last-file', activeFile);
    localStorage.setItem('tabscii:filename:' + activeFile, $('filename').value);
    $('save-state').textContent = 'Draft saved in this browser';
  } catch {
    $('save-state').textContent = 'Draft could not be saved. Download a copy to keep it.';
  }
}
editor.on('change', () => {
  $('save-state').textContent = 'Saving draft…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 300);
  if (playing || preparing) stop();
});
window.addEventListener('pagehide', saveDraft);
$('filename').addEventListener('input', saveDraft);

async function openFile(path, suppliedText) {
  const version = ++loadVersion;
  stop();
  saveDraft();
  status('Opening tab…');
  try {
    let session = sessions.get(path);
    if (!session) {
      const saved = storageRead(DRAFT_PREFIX + path);
      let text = suppliedText ?? saved;
      if (text === null || text === undefined) {
        const response = await fetch('files/' + path.split('/').map(encodeURIComponent).join('/'));
        if (!response.ok) throw new Error(`The tab could not be loaded (${response.status}).`);
        text = await response.text();
      }
      session = ace.createEditSession(text, 'ace/mode/text');
      session.setUseWorker(false);
      if (version !== loadVersion) return;
      sessions.set(path, session);
    }
    if (version !== loadVersion) return;
    activeFile = path;
    editor.setSession(session);
    $('filename').value = storageRead('tabscii:filename:' + path) || path.split('/').pop().replace(/\.txt$/i, '');
    selectStrings();
    $('save-state').textContent = storageRead(DRAFT_PREFIX + path) !== null
      ? 'Saved draft restored' : 'Edits save in this browser';
    status('Ready. Select strings, then press Play.');
    try { localStorage.setItem('tabscii:last-file', path); } catch { /* Downloads still work. */ }
  } catch (error) {
    if (version === loadVersion) status(error.message + ' Your current tab is still open.');
  }
}

function tabRows() {
  return editor.session.getDocument().getAllLines().flatMap((text, row) => {
    if (!/^\s*(?:[eEbBgGdDaA](?:[#b]?\d)?\s*)?\|/.test(text) || !/[-0-9]/.test(text)) return [];
    let column = text.indexOf('|') + 1;
    while (text[column] === '|') column++;
    const tags = text.slice(column - 1).match(/^(?:\|(?:[A-G](?:[#b]?\d|\d[#b]?)|[IT][+-]?\d+)\s*)+/);
    if (tags) column = column - 1 + tags[0].length;
    return [{ row, column }];
  });
}
function blockAt(row) {
  const rows = tabRows();
  if (!rows.length) return [];
  let index = rows.findIndex(item => item.row >= row);
  if (index < 0) index = 0;
  const target = index;
  while (index > 0 && rows[index].row - rows[index - 1].row <= 1) index--;
  index += Math.floor((target - index) / 6) * 6;
  const block = [];
  for (let i = index; i < rows.length && block.length < 6; i++) {
    if (block.length && rows[i].row - block.at(-1).row > 1) break;
    block.push(rows[i]);
  }
  return block;
}
function showPositions(positions) {
  if (!positions.length) return;
  editor.selection.setSelectionRange(new Range(positions[0].row, positions[0].column, positions[0].row, positions[0].column));
  for (const { row, column } of positions.slice(1)) editor.selection.addRange(new Range(row, column, row, column));
  if (positions[0].row !== visibleRow) {
    visibleRow = positions[0].row;
    editor.scrollToLine(visibleRow, true, false);
  }
}
function selectStrings() {
  stop();
  const cursor = editor.getCursorPosition();
  const rows = blockAt(cursor.row);
  if (!rows.length) { status('Add tab lines such as E|---0---2---| to play.'); return; }
  const current = rows.find(p => p.row === cursor.row);
  const offset = current ? Math.max(0, cursor.column - current.column) : 0;
  startPositions = rows.map(p => ({ row: p.row, column: Math.min(p.column + offset, editor.session.getLine(p.row).length) }));
  showPositions(startPositions);
  status(`${rows.length} strings selected. Press Play or Ctrl/⌘+Enter.`);
}
function makeVoices(positions) {
  const tuning = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
  return positions.map((point, index) => {
    const position = { ...point };
    const virtualEditor = {
      getCursorPosition: () => ({ ...position }),
      getSession: () => editor.session,
      getValue: () => editor.getValue(),
      navigateTo(row, column) { position.row = row; position.column = column; },
      navigateRight(count = 1) { position.column += count; },
      renderer: { scrollToX() {} },
    };
    const string = new TabString(virtualEditor);
    // Advance all selected strings together, even for uneven/retuned blocks.
    string.autoAdvance = false;
    string.openNote ??= tuning[index % 6];
    return { string, position };
  });
}
function setPlaying(value) {
  playing = value;
  $('toggle').textContent = value ? 'Pause' : 'Play';
  $('toggle').setAttribute('aria-pressed', String(value));
}
function stop(preservePosition = false) {
  // Bring a delayed animation frame up to the sound that has already played.
  if (preservePosition) transport?.render();
  pausedFrame = preservePosition ? lastFrame : undefined;
  lastFrame = undefined;
  playVersion++;
  transport?.stop();
  transport = undefined;
  preparing = false;
  setPlaying(false);
  audio.stop();
}
function scheduleStep(when) {
  const finished = voices.every(({ position }) => position.column >= editor.session.getLine(position.row).trimEnd().length);
  if (finished) {
    const lastRow = Math.max(...voices.map(v => v.position.row));
    const next = tabRows().find(p => p.row > lastRow);
    if (!next) return null;
    voices = makeVoices(blockAt(next.row));
  }
  const frame = [];
  scheduledTime = when;
  try {
    for (const { string, position } of voices) {
      string.play();
      // Header/bar commands can move the parser. Capture the note's position
      // before advancing to the next column, and display it when it is heard.
      frame.push({ ...position });
      position.column++;
    }
  } finally {
    scheduledTime = undefined;
  }
  return { positions: frame, nextPositions: voices.map(v => ({ ...v.position })) };
}
function intervalDuration() { return 15000 / Math.max(30, Math.min(400, Number($('rate').value) || 120)); }
async function play() {
  if (instrumentLoading) { status('The instrument is still loading. Press Play when it is ready.'); return; }
  if (playing || preparing) { stop(true); status('Paused.'); return; }
  const ranges = editor.selection.getAllRanges();
  let positions = ranges.map(range => {
    const cursor = range.cursor || (ranges.length === 1 ? editor.getCursorPosition() : range.end);
    return { row: cursor.row, column: cursor.column };
  });
  if (ranges.length === 1 && ranges[0].start.row !== ranges[0].end.row) {
    const { start, end } = ranges[0];
    positions = tabRows().filter(p => p.row >= start.row && p.row <= end.row).slice(0, 6)
      .map(p => ({ row: p.row, column: Math.max(p.column, Math.min(start.column, end.column)) }));
  }
  if (positions.length === 1) {
    const rows = blockAt(positions[0].row);
    if (!rows.some(p => p.row === positions[0].row)) {
      selectStrings();
      positions = startPositions.map(p => ({ ...p }));
    }
  }
  if (!positions.length || !tabRows().length) { status('Open or write a tab first.'); return; }
  positions.sort((a, b) => a.row - b.row);
  if (pausedFrame && JSON.stringify(positions) === JSON.stringify(pausedFrame.positions)) {
    positions = pausedFrame.nextPositions.map(p => ({ ...p }));
  }
  pausedFrame = undefined;
  startPositions = positions.map(p => ({ ...p }));
  const version = ++playVersion;
  preparing = true;
  status('Loading sound…');
  try {
    await audio.wake();
    if (version !== playVersion) return;
    preparing = false;
    voices = makeVoices(positions);
    setPlaying(true);
    status('Playing · one column per sixteenth note');
    transport = new PlaybackClock({
      context: audio.context,
      duration: () => intervalDuration() / 1000,
      schedule: scheduleStep,
      draw: frame => { lastFrame = frame; showPositions(frame.positions); },
      finish: () => {
        transport?.stop();
        transport = undefined;
        lastFrame = pausedFrame = undefined;
        setPlaying(false);
        // Scheduled samples finish their natural release after the final column.
        status('Finished. Rewind to play again.');
      },
    });
    transport.start();
  } catch (error) { if (version === playVersion) { stop(); status(error.message); } }
}

$('toggle').addEventListener('click', play);
$('select-strings').addEventListener('click', selectStrings);
$('rewind').addEventListener('click', () => {
  stop();
  const rows = blockAt(startPositions[0]?.row ?? editor.getCursorPosition().row);
  startPositions = rows;
  showPositions(rows);
  status('Rewound to the start of these strings.');
});
editor.commands.addCommand({ name: 'tabscii-play', bindKey: { win: 'Ctrl-Enter', mac: 'Command-Enter' }, exec: play, readOnly: true });
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !editor.isFocused()) { event.preventDefault(); play(); }
});
$('rate').addEventListener('change', () => {
  $('rate').value = Math.max(30, Math.min(400, Number($('rate').value) || 120));
  if (playing) { stop(true); play(); }
});
$('fontSize').addEventListener('input', () => editor.setFontSize(Math.max(10, Math.min(32, Number($('fontSize').value) || 16))));
$('theme').addEventListener('change', event => editor.setTheme('ace/theme/' + event.detail));
$('instrument').addEventListener('change', async event => {
  const version = ++instrumentVersion;
  instrumentLoading = true;
  stop();
  status('Loading instrument…');
  try { await audio.selectInstrument(event.detail); if (version === instrumentVersion) status(`${audio.name} ready.`); }
  catch (error) {
    if (version === instrumentVersion) { $('instrument').value = audio.name; status(error.message); }
  } finally { if (version === instrumentVersion) instrumentLoading = false; }
});
for (const library of ['tabscii', 'classtab']) {
  $(library).addEventListener('change', event => {
    if (event.detail) openFile(`${library}/${decodeURIComponent(event.detail)}`);
  });
}
$('open').addEventListener('click', () => {
  const open = $('menu').classList.toggle('open');
  $('open').setAttribute('aria-expanded', String(open));
  editor.resize();
});
if (matchMedia('(max-width: 700px)').matches) {
  $('menu').classList.remove('open'); $('open').setAttribute('aria-expanded', 'false');
}
$('upload').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { status('Choose a text tab smaller than 2 MB.'); return; }
  await openFile('local/' + Date.now() + '/' + file.name, await file.text());
  saveDraft();
  event.target.value = '';
});
$('new-file').addEventListener('click', async () => {
  await openFile('local/' + Date.now() + '/Untitled.txt', 'E|----------------|\nB|----------------|\nG|----------------|\nD|----------------|\nA|----------------|\nE|----------------|\n');
  saveDraft();
});
$('reset-draft').addEventListener('click', () => {
  if (!activeFile || activeFile.startsWith('local/')) { status('Choose a library tab to restore its original text.'); return; }
  const path = activeFile;
  fetch('files/' + path.split('/').map(encodeURIComponent).join('/')).then(async response => {
    if (!response.ok) throw new Error('The original tab could not be loaded.');
    const original = await response.text();
    if (activeFile !== path) return;
    stop();
    // The replacement remains in Ace's undo history.
    editor.session.replace(new Range(0, 0, editor.session.getLength(), 0), original);
    saveDraft();
    status('Original restored. Use Undo to recover your edits.');
  }).catch(error => status(error.message));
});
let downloadUrl;
$('download').addEventListener('click', () => {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = URL.createObjectURL(new Blob([editor.getValue()], { type: 'text/plain;charset=utf-8' }));
  $('download').href = downloadUrl;
  $('download').download = ($('filename').value.trim().replace(/[\\/:*?"<>|]/g, '_') || 'Untitled') + '.txt';
  saveDraft();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
await openFile(storageRead('tabscii:last-file') || DEFAULT_FILE);
