const SOUNDFONTS = 'https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@044fab8e1456bfafc5776e86dfd6bb8697149aef/FluidR3_GM/';
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const keyToNote = {};
for (let octave = -1; octave <= 9; octave++) {
  for (const [letter, pitch] of Object.entries(SEMITONES)) {
    for (const [accidental, offset] of [['', 0], ['#', 1], ['b', -1]]) {
      const note = 12 * (octave + 1) + pitch + offset;
      keyToNote[`${letter}${accidental}${octave}`] = note;
      keyToNote[`${letter}${octave}${accidental}`] = note;
    }
  }
}
export function parseSoundfont(text) {
  const assignment = text.match(/MIDI\.Soundfont\.[a-z0-9_]+\s*=\s*/i);
  const start = assignment ? text.indexOf('{', assignment.index + assignment[0].length) : text.indexOf('{');
  const object = text.slice(start, text.lastIndexOf('}') + 1);
  const samples = JSON.parse(object.replace(/,\s*}$/, '}'));
  if (!Object.values(samples).some(value => typeof value === 'string' && value.startsWith('data:audio/'))) {
    throw new Error('The instrument has no audio samples.');
  }
  return samples;
}
export function instrumentId(name) {
  return name.replace(/[^a-z0-9 ]/gi, '').replace(/ /g, '_').toLowerCase();
}

class TabAudio {
  context;
  samples;
  buffers = new Map();
  sources = new Set();
  name = 'Acoustic Grand Piano';
  loadVersion = 0;

  async selectInstrument(name) {
    const version = ++this.loadVersion;
    const id = instrumentId(name);
    const url = id === 'acoustic_grand_piano' ? './assets/soundfonts/acoustic_grand_piano.json' : `${SOUNDFONTS}${id}-mp3.js`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('Instrument could not be loaded. Choose another instrument or try again.');
    const samples = parseSoundfont(await response.text());
    if (version !== this.loadVersion) return;
    this.stop();
    this.samples = samples;
    this.name = name;
    this.buffers.clear();
  }

  async wake() {
    const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContext) throw new Error('Audio is not supported in this browser.');
    this.context ??= new AudioContext({ latencyHint: 'interactive' });
    await this.context.resume();
    if (!this.samples) await this.selectInstrument(this.name);
    const samples = this.samples;
    await Promise.all(Object.entries(samples).map(async ([key, data]) => {
      const note = keyToNote[key];
      if (!Number.isFinite(note) || this.buffers.has(note) || typeof data !== 'string' || !data.startsWith('data:audio/')) return;
      const bytes = await (await fetch(data)).arrayBuffer();
      const buffer = await this.context.decodeAudioData(bytes);
      if (samples === this.samples) this.buffers.set(note, buffer);
    }));
  }

  noteOn(channel, note, velocity = 100, when = this.context?.currentTime) {
    if (!this.context || this.context.state !== 'running' || !Number.isInteger(note) || note < 0 || note > 127 || !this.buffers.size) return;
    const nearest = [...this.buffers.keys()].reduce((best, key) => Math.abs(key - note) < Math.abs(best - note) ? key : best);
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = this.buffers.get(nearest);
    source.playbackRate.value = 2 ** ((note - nearest) / 12);
    const now = Math.max(this.context.currentTime, Number.isFinite(when) ? when : this.context.currentTime);
    gain.gain.setValueAtTime(Math.max(0, Math.min(127, velocity)) / 127 * 0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    source.connect(gain).connect(this.context.destination);
    this.sources.add(source);
    source.onended = () => { this.sources.delete(source); source.disconnect(); gain.disconnect(); };
    source.start(now);
    source.stop(now + 2);
  }

  stop() {
    for (const source of this.sources) { try { source.stop(); } catch { /* Already ended. */ } }
    this.sources.clear();
  }
}
export const audio = new TabAudio();
