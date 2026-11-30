import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSoundfont, keyToNote, instrumentId } from '../src/audio.js';

test('soundfonts parse as data without executing their JavaScript wrappers', () => {
  const wrapper = `if (!MIDI) var MIDI = {}; MIDI.Soundfont = {}; MIDI.Soundfont.piano = {"C4":"data:audio/mp3;base64,AA==",};`;
  assert.equal(parseSoundfont(wrapper).C4, 'data:audio/mp3;base64,AA==');
  assert.equal(parseSoundfont('{"C4":"data:audio/mp3;base64,AA=="}').C4, 'data:audio/mp3;base64,AA==');
  assert.throws(() => parseSoundfont('{"C4": (() => globalThis.compromised = true)()}'));
  assert.equal(globalThis.compromised, undefined);
  assert.throws(() => parseSoundfont('{"name":"empty"}'));
});

test('sample pitches and instrument names match the upstream soundfont convention', () => {
  assert.equal(keyToNote.C4, 60);
  assert.equal(keyToNote.E2, 40);
  assert.equal(keyToNote['F#3'], 54);
  assert.equal(keyToNote.F3, 53);
  assert.equal(keyToNote['Bb3'], 58);
  assert.equal(instrumentId('Lead 8 (bass + lead)'), 'lead_8_bass__lead');
  assert.equal(instrumentId('Acoustic Guitar (nylon)'), 'acoustic_guitar_nylon');
});
