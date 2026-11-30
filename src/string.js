// One playback voice for each Ace cursor. Reading a voice must never change
// Ace's selection: the other cursors are the other strings of the instrument.
function string(editor) {
  this.editor = editor;
  this.skips = 4;
  this.position = this.getPosition();
  this.textInFront = this.getTextInFront();
  this.textToCursor = this.getTextToCursor();
  this.openNote = this.getOpenNote();
  this.instrument = this.getInstrument();
  this.transpose = this.getTranspose();
}

const standardTuning = { e: 'E4', B: 'B3', G: 'G3', D: 'D3', A: 'A2', E: 'E2' };
const pitchClasses = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parseNote(value) {
  // Older Tabscii files also put the accidental after the octave (F3#).
  const match = /^([A-G])([#b]?)(-?\d)([#b]?)$/.exec(value || '');
  if (!match || (match[2] && match[4])) return null;
  return match[1] + (match[2] || match[4]) + match[3];
}

function noteNumber(value) {
  const note = parseNote(value);
  if (!note) return NaN;
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(note);
  return (Number(match[3]) + 1) * 12 + pitchClasses[match[1]] +
    (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0);
}

function leadingTuning(line) {
  const custom = /^\s*\|([A-G](?:[#b]?-?\d|\d[#b]))(?=[\s|]|$)/.exec(line);
  if (custom) return { note: parseNote(custom[1]), length: custom[0].length, custom: true };
  const standard = /^\s*([eBGDAE])\|/.exec(line);
  return standard ? { note: standardTuning[standard[1]], label: standard[1], length: standard[0].length, custom: false } : null;
}

string.prototype.getPosition = function() {
  return this.editor.getCursorPosition();
};

string.prototype.getLine = function(row = this.getPosition().row) {
  const session = this.editor.getSession ? this.editor.getSession() : this.editor.session;
  return session && session.getLine ? session.getLine(row) :
    (this.editor.getValue().split('\n')[row] || '');
};

string.prototype.getTuning = function(row = this.getPosition().row) {
  const tuning = leadingTuning(this.getLine(row));
  // Many ordinary tabs write both E strings in uppercase. The E above B is
  // the high string; the final E (or a standalone E) is the low string.
  if (tuning && tuning.label === 'E' && /^\s*B\|/.test(this.getLine(row + 1))) tuning.note = 'E4';
  return tuning;
};

string.prototype.getTextInFront = function() {
  this.position = this.getPosition();
  return this.getLine(this.position.row).slice(this.position.column, this.position.column + 16);
};

string.prototype.getTextToCursor = function() {
  this.position = this.getPosition();
  return this.getLine(this.position.row).slice(0, this.position.column);
};

string.prototype.getOpenNote = function() {
  const matches = [...this.textToCursor.matchAll(/\|([A-G](?:[#b]?-?\d|\d[#b]))(?=[\s|]|$)/g)];
  const leading = this.getTuning();
  this.openNote = matches.length ? parseNote(matches[matches.length - 1][1]) :
    leading ? leading.note : null;
  return this.openNote;
};

string.prototype.getInstrument = function() {
  const matches = [...this.textToCursor.matchAll(/\|I(\d+)(?=[\s|]|$)/g)];
  this.instrument = matches.length ? Number(matches[matches.length - 1][1]) : 0;
  return this.instrument;
};

string.prototype.getTranspose = function() {
  const matches = [...this.textToCursor.matchAll(/\|T([+-]?\d+)(?=[\s|]|$)/g)];
  this.transpose = matches.length ? Number(matches[matches.length - 1][1]) : 0;
  return this.transpose;
};

string.prototype.play = function() {
  const visited = new Set();
  // Headers can lead to other headers or jumps. A malformed loop must not
  // recurse forever, hang the editor, or send a non-number to MIDI.js.
  for (let commands = 0; commands < 128; commands++) {
    const position = this.getPosition();
    const key = position.row + ':' + position.column;
    if (visited.has(key)) return;
    visited.add(key);
    const leading = this.getTuning(position.row);
    if (leading && !leading.custom && position.column < leading.length) {
      this.openNote = leading.note;
      this.editor.navigateTo(position.row, leading.length);
      continue;
    }
    const str = this.getTextInFront();
    if (str[0] === '-' && str[1] === '|' && str[2] === '-') this.getSkips(str);
    if (str[0] === '|') {
      if (this.doFunction(str)) continue;
      return;
    }
    if (!/^[0-9a-z]$/i.test(str[0] || '')) return;
    let fret = parseInt(str[0], 36);
    if (leading && !leading.custom) {
      // Ordinary ASCII tabs use decimal frets. Keep the width of a two-digit
      // fret in the text: only its first column sounds, so other strings stay
      // in time. Technique letters describe the surrounding notes, not frets.
      if (/^[hpbsgtrxv]$/.test(str[0])) return;
      if (/^\d$/.test(str[0])) {
        const line = this.getLine(position.row);
        if (/\d/.test(line[position.column - 1] || '')) return;
        fret = Number(/^\d+/.exec(line.slice(position.column))[0]);
      }
    }
    const note = noteNumber(this.openNote) + fret + Number(this.transpose);
    if (!Number.isInteger(note) || note < 0 || note > 127) return;
    const channel = Number(this.instrument);
    MIDI.noteOn(Number.isInteger(channel) && channel >= 0 && channel < 16 ? channel : 0, note, 127);
    return note;
  }
};

string.prototype.getSkips = function(str) {
  for (let offset = 3; offset <= 5; offset++) {
    if (/^[0-9a-z]$/i.test(str[offset] || '')) {
      this.skips = offset - 1;
      break;
    }
  }
  return this.skips;
};

string.prototype.doFunction = function(str) {
  let match;
  const position = this.getPosition();
  const session = this.editor.getSession ? this.editor.getSession() : this.editor.session;
  const lineCount = session && session.getLength ? session.getLength() : this.editor.getValue().split('\n').length;
  if ((match = /^\|L(\d+)(?=[\s|]|$)/.exec(str))) {
    const row = Number(match[1]) - 1;
    if (row < 0 || row >= lineCount) return false;
    this.editor.navigateTo(row, this.getLine(row).startsWith('-') ? this.skips - 1 : 0);
  } else if (/^\|\s*$/.test(str) && position.column + str.length >= this.getLine(position.row).length) {
    if (this.autoAdvance === false) return false;
    // Continue on the same string of the next six-line tab block, without
    // Ace.find's wrapping or selection changes. Prefer the matching tuning.
    const currentTuning = this.getTuning(position.row);
    let rows = 0;
    let nextRow = -1;
    for (let row = position.row + 1; row < lineCount; row++) {
      const line = this.getLine(row);
      const tuning = this.getTuning(row);
      if (currentTuning ? tuning && tuning.note === currentTuning.note : /^\S/.test(line) && ++rows === 6) {
        nextRow = row;
        break;
      }
    }
    if (nextRow < 0) return false;
    this.editor.navigateTo(nextRow, this.getLine(nextRow).startsWith('-') ? this.skips - 1 : 0);
  } else if (this.getTuning(position.row) && !this.getTuning(position.row).custom) {
    // Ordinary bars are separators, including immediately before 10 or 12.
    this.editor.navigateTo(position.row, position.column + 1);
  } else if (str[1] === '-') {
    const tuning = this.getTuning(position.row);
    this.editor.navigateTo(position.row, position.column + (tuning && !tuning.custom ? 1 : this.skips));
  } else if ((match = /^\|([A-G](?:[#b]?-?\d|\d[#b]))(?=[\s|]|$)[ \t]*/.exec(str))) {
    this.openNote = parseNote(match[1]);
    this.editor.navigateTo(position.row, position.column + match[0].length);
  } else if ((match = /^\|I(\d+)(?=[\s|]|$)[ \t]*/.exec(str))) {
    this.instrument = Number(match[1]);
    this.editor.navigateTo(position.row, position.column + match[0].length);
  } else if ((match = /^\|T([+-]?\d+)(?=[\s|]|$)[ \t]*/.exec(str))) {
    this.transpose = Number(match[1]);
    this.editor.navigateTo(position.row, position.column + match[0].length);
  } else if (/^\|[0-9a-z](?=[\s|\-]|$)/i.test(str)) {
    // A normal bar can be followed immediately by a fret, with no padding.
    this.editor.navigateTo(position.row, position.column + 1);
  } else {
    return false;
  }
  if (this.editor.renderer && this.editor.renderer.scrollToX && this.getPosition().row !== position.row) {
    this.editor.renderer.scrollToX(0);
  }
  return true;
};

export default string;
