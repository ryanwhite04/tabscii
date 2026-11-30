import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// The browser imports this file as ESM; the legacy package itself is CommonJS.
const source = await readFile(new URL('../src/string.js', import.meta.url), 'utf8');
const { default: InstrumentString } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

function setup(text, row = 0, column = 0) {
  const lines = text.split('\n');
  let position = { row, column };
  const calls = [];
  const navigation = [];
  const forbidden = () => { throw new Error('Playback changed the editor selection'); };
  const session = { getLine: row => lines[row] || '', getLength: () => lines.length };
  const editor = {
    getCursorPosition: () => ({ ...position }),
    getSession: () => session,
    getValue: () => text,
    navigateTo(row, column) {
      assert.ok(row >= 0 && row < lines.length, 'Navigation stays inside the document');
      position = { row, column: Math.min(column, lines[row].length) };
      navigation.push({ ...position });
    },
    selection: { setSelectionRange: forbidden },
    clearSelection: forbidden,
    getCopyText: forbidden,
    find: forbidden,
    renderer: { scrollToX() {} },
  };
  globalThis.MIDI = { noteOn: (...args) => calls.push(args) };
  return { voice: new InstrumentString(editor), editor, calls, navigation };
}

const prefix = '|E4 |I0 |T0 |';

test('rests, whitespace, punctuation and the end of a line never reach MIDI', () => {
  for (const rest of ['-', ' ', '\t', '', '/', '\\', '*', '~']) {
    const { voice, calls } = setup(prefix + rest, 0, prefix.length);
    voice.play();
    assert.deepEqual(calls, [], JSON.stringify(rest));
  }
});

test('reading and playing a note leaves the existing selection alone', () => {
  const { voice, editor, calls } = setup(prefix + '3', 0, prefix.length);
  assert.equal(voice.getTextToCursor(), prefix);
  assert.equal(voice.getTextInFront(), '3');
  voice.play();
  assert.deepEqual(calls, [[0, 67, 127]]);
  assert.deepEqual(editor.getCursorPosition(), { row: 0, column: prefix.length });
});

test('both cases of base36 frets are playable, including high frets', () => {
  const header = '|E2 |I0 |T0 |';
  for (const [fret, expected] of [['0', 40], ['9', 49], ['a', 50], ['A', 50], ['z', 75], ['Z', 75]]) {
    const { voice, calls } = setup(header + fret, 0, header.length);
    voice.play();
    assert.deepEqual(calls, [[0, expected, 127]], fret);
  }
});

test('custom tuning, signed transpose, and valid channels work from the first column', () => {
  for (const [text, expected] of [
    ['|F#3 |I2 |T-12 |a', [2, 52, 127]],
    ['|F3# |I2 |T-12 |A', [2, 52, 127]],
    ['|Bb3 |I0 |T+2 |0', [0, 60, 127]],
  ]) {
    const { voice, calls } = setup(text);
    voice.play();
    assert.deepEqual(calls, [expected], text);
  }
});

test('the most recent preceding header determines the current tuning and transpose', () => {
  const text = '|E4 |I0 |T1 |---|F3 |I3 |T-2 |1';
  const { voice, calls } = setup(text, 0, text.length - 1);
  assert.equal(voice.openNote, 'F3');
  assert.equal(voice.transpose, -2);
  voice.play();
  assert.deepEqual(calls, [[3, 52, 127]]);
});

test('invalid notes and notes outside the MIDI range are ignored', () => {
  for (const text of ['|B9 |T0 |Z', '|C-1 |T-1 |0', '|E4 |T999 |0']) {
    const { voice, calls } = setup(text);
    voice.play();
    assert.deepEqual(calls, [], text);
  }
  const { voice, calls } = setup('0');
  voice.play();
  assert.deepEqual(calls, []);
});

test('invalid channel tags cannot access MIDI channels outside 0 through 15', () => {
  const { voice, calls } = setup('|E4 |I25 |T0 |0');
  voice.play();
  assert.deepEqual(calls, [[0, 64, 127]]);
});

test('unknown commands and a trailing bar stop safely without wrapping', () => {
  for (const token of ['|Q0', '|?', '|', '|   ', '||']) {
    const text = prefix + token;
    const { voice, editor, calls, navigation } = setup(text, 0, prefix.length);
    assert.doesNotThrow(() => voice.play());
    assert.deepEqual(calls, [], token);
    assert.deepEqual(navigation, [], token);
    assert.deepEqual(editor.getCursorPosition(), { row: 0, column: prefix.length });
  }
});

test('skip distances belong to each voice and recognize uppercase frets', () => {
  const first = setup(prefix + '0').voice;
  const second = setup(prefix + '0').voice;
  assert.equal(first.getSkips('-|-0'), 2);
  assert.equal(second.getSkips('-|---A'), 4);
  assert.equal(first.skips, 2);
  assert.equal(second.skips, 4);
  assert.equal(Object.hasOwn(InstrumentString.prototype, 'skips'), false);
});

test('legacy skip tokens reach the note in the same playback step', () => {
  const { voice, calls } = setup(prefix + '-0', 0, prefix.length - 1);
  voice.skips = 2;
  voice.play();
  assert.deepEqual(calls, [[0, 64, 127]]);
});

test('line jumps use one-based rows and cannot recurse forever or leave the document', () => {
  const { voice, calls } = setup('|L02\n' + prefix + '0');
  voice.play();
  assert.deepEqual(calls, [[0, 64, 127]]);
  for (const text of ['|L01', '|L00', '|L99', '|L02\n|L01']) {
    const { voice, calls, navigation } = setup(text);
    assert.doesNotThrow(() => voice.play());
    assert.deepEqual(calls, []);
    assert.ok(navigation.length <= 2, text);
  }
});

test('ordinary tablature labels choose high-to-low tuning instead of sounding as frets', () => {
  for (const [header, expected] of [['e', 64], ['B', 59], ['G', 55], ['D', 50], ['A', 45], ['E', 40]]) {
    const { voice, calls } = setup(header + '|0');
    voice.play();
    assert.deepEqual(calls, [[0, expected, 127]], header);
  }
  const { voice, calls } = setup('E|0\nB|0\nG|0\nD|0\nA|0\nE|0');
  voice.play();
  assert.deepEqual(calls, [[0, 64, 127]], 'Uppercase E above the B string is high E');
});

test('end bars continue on the same string of the next block without selecting text', () => {
  const text = ['e|0|', 'B|0|', 'G|0|', 'D|0|', 'A|0|', 'E|0|', '', 'e|2|'].join('\n');
  const { voice, editor, calls } = setup(text, 0, 3);
  voice.play();
  assert.deepEqual(calls, [[0, 66, 127]]);
  assert.deepEqual(editor.getCursorPosition(), { row: 7, column: 2 });
});

test('ordinary decimal frets sound once without collapsing their text columns', () => {
  const text = 'e|--10----12----24--';
  const { voice, editor, calls } = setup(text, 0, 2);
  for (let column = 2; column < text.length; column++) {
    editor.navigateTo(0, column);
    voice.play();
    assert.deepEqual(editor.getCursorPosition(), { row: 0, column }, 'A fret never moves the playback cursor');
  }
  assert.deepEqual(calls, [[0, 74, 127], [0, 76, 127], [0, 88, 127]]);
});

test('a decimal fret immediately after a bar is interpreted as one note', () => {
  const { voice, editor, calls } = setup('e|0|12--', 0, 3);
  voice.play();
  assert.deepEqual(calls, [[0, 76, 127]]);
  assert.deepEqual(editor.getCursorPosition(), { row: 0, column: 4 });
  editor.navigateTo(0, 5);
  voice.play();
  assert.equal(calls.length, 1, 'The second digit is silent');
});

test('ordinary guitar annotations are silent while explicit base36 letters remain available', () => {
  for (const annotation of ['h', 'p', 'b', 's', 'g', 't', 'r', 'x', 'v', '/', '\\', '~', '=', '(', ')', '<', '>']) {
    const { voice, calls } = setup('e|' + annotation, 0, 2);
    voice.play();
    assert.deepEqual(calls, [], annotation);
  }
  for (const [fret, note] of [['a', 74], ['A', 74], ['B', 75], ['H', 81]]) {
    const { voice, calls } = setup('e|' + fret, 0, 2);
    voice.play();
    assert.deepEqual(calls, [[0, note, 127]], fret);
  }
});

test('custom Tabscii frets stay single-character base36 even next to another digit', () => {
  const { voice, editor, calls } = setup(prefix + '12', 0, prefix.length);
  voice.play();
  editor.navigateTo(0, prefix.length + 1);
  voice.play();
  assert.deepEqual(calls, [[0, 65, 127], [0, 66, 127]]);
});

test('the bundled Heartbeats tab traverses block boundaries with valid notes', async () => {
  const song = await readFile(new URL('../src/files/tabscii/Heartbeats.txt', import.meta.url), 'utf8');
  const lines = song.split('\n');
  const firstStringRow = lines.findIndex(line => line.startsWith('|E4 '));
  let totalNotes = 0;
  for (let row = firstStringRow; row < firstStringRow + 6; row++) {
    const { voice, editor, calls, navigation } = setup(song, row, 13);
    for (let tick = 0; tick < 1600; tick++) {
      voice.play();
      const position = editor.getCursorPosition();
      // The app advances all cursors once after each playback step.
      editor.navigateTo(position.row, position.column + 1);
    }
    assert.ok(navigation.some(position => position.row > row + 6), 'Playback reaches another tab block');
    assert.ok(calls.every(([channel, note]) => Number.isInteger(channel) && Number.isInteger(note) && note >= 0 && note <= 127));
    totalNotes += calls.length;
  }
  assert.ok(totalNotes > 20, 'The bundled song produces notes across multiple strings');
});
