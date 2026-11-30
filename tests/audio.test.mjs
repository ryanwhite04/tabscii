import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audio, parseSoundfont, keyToNote, instrumentId } from '../src/audio.js';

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

test('notes and their envelopes use the same future audio time; pause cancels queued notes', () => {
  const calls = [];
  const source = { playbackRate: {}, connect() { return this; }, disconnect() {},
    start: time => calls.push(['start', time]), stop: time => calls.push(['stop', time]) };
  const gain = { connect() {}, disconnect() {}, gain: {
    setValueAtTime: (value, time) => calls.push(['gain', time]),
    exponentialRampToValueAtTime: (value, time) => calls.push(['release', time]),
  } };
  audio.context = { state: 'running', currentTime: 10, destination: {},
    createBufferSource: () => source, createGain: () => gain };
  // Source.connect normally returns the connected GainNode.
  source.connect = () => gain;
  audio.buffers.set(60, {});
  try {
    audio.noteOn(0, 60, 100, 10.08);
    assert.deepEqual(calls, [['gain', 10.08], ['release', 11.88], ['start', 10.08], ['stop', 12.08]]);
    audio.stop();
    assert.deepEqual(calls.at(-1), ['stop', undefined]);
    assert.equal(audio.sources.size, 0);
  } finally {
    audio.context = undefined;
    audio.buffers.clear();
    audio.sources.clear();
  }
});
