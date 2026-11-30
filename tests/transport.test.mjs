import assert from 'node:assert/strict';
import test from 'node:test';
import { PlaybackClock } from '../src/transport.js';

function fixture({ duration = 0.025, count = Infinity, context = {} } = {}) {
  const audioContext = { currentTime: 0, baseLatency: 0, outputLatency: 0, ...context };
  const intervals = new Map();
  const frames = new Map();
  const scheduled = [];
  const drawn = [];
  let performanceTime = 0;
  let id = 0;
  let nextColumn = 0;
  let finished = 0;
  const clock = new PlaybackClock({
    context: audioContext,
    duration: () => duration,
    schedule(when) {
      if (nextColumn >= count) return null;
      const frame = { column: nextColumn++ };
      scheduled.push({ when, frame });
      return frame;
    },
    draw: frame => drawn.push(frame),
    finish() { finished++; clock.stop(); },
    now: () => performanceTime,
    timer: {
      setInterval(callback, milliseconds) { intervals.set(++id, { callback, milliseconds }); return id; },
      clearInterval(id) { intervals.delete(id); },
    },
    raf: {
      requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
      cancelAnimationFrame(id) { frames.delete(id); },
    },
  });
  return {
    clock, context: audioContext, scheduled, drawn, intervals, frames,
    get finished() { return finished; },
    advance(seconds, milliseconds = seconds * 1000) {
      audioContext.currentTime = seconds;
      performanceTime = milliseconds;
    },
    animationFrame() {
      const [id, callback] = frames.entries().next().value;
      frames.delete(id);
      callback();
    },
  };
}

function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`); }

test('start schedules ahead against the audio clock without drawing future columns', () => {
  const f = fixture();
  f.clock.start();
  assert.deepEqual(f.scheduled.map(item => item.frame.column), [0, 1, 2]);
  f.scheduled.forEach((item, index) => close(item.when, 0.035 + index * 0.025));
  assert.deepEqual(f.drawn, []);
  assert.equal(f.intervals.size, 1);
  assert.equal([...f.intervals.values()][0].milliseconds, 25);
  assert.equal(f.frames.size, 1);
});

test('the visible column is the sounding column, never the next queued column', () => {
  const f = fixture();
  f.clock.start();
  f.advance(0.034);
  f.clock.render();
  assert.deepEqual(f.drawn, []);
  f.advance(0.035);
  f.clock.render();
  assert.deepEqual(f.drawn, [{ column: 0 }]);
  f.advance(0.059);
  f.clock.render();
  assert.equal(f.drawn.at(-1).column, 0);
  f.advance(0.061);
  f.clock.render();
  assert.equal(f.drawn.at(-1).column, 1);
  assert.equal(f.clock.lastDisplayed.column, 1);
});

test('an animation frame draws only the latest audible position after skipped frames', () => {
  const f = fixture();
  f.clock.start();
  f.advance(0.09);
  f.animationFrame();
  assert.deepEqual(f.drawn, [{ column: 2 }]);
  assert.equal(f.frames.size, 1, 'Only one next animation frame is requested');
});

test('output timestamps map audible audio time to performance time', () => {
  const f = fixture({
    context: { currentTime: 1, getOutputTimestamp: () => ({ contextTime: 1, performanceTime: 2000 }) },
  });
  f.clock.start();
  f.advance(1.2, 2050);
  close(f.clock.audibleTime(), 1.05);
  f.clock.render();
  assert.deepEqual(f.drawn, [{ column: 0 }], 'Queued columns after 1.05 are not yet audible');
});

test('output timestamp extrapolation cannot advance beyond the audio clock', () => {
  const f = fixture({ context: { getOutputTimestamp: () => ({ contextTime: 20, performanceTime: 1000 }) } });
  f.advance(1, 2000);
  assert.equal(f.clock.audibleTime(), 1);
});

test('zero initial timestamps use base and output latency until valid timestamps exist', () => {
  const f = fixture({ context: {
    baseLatency: 0.01,
    outputLatency: 0.02,
    getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }),
  } });
  f.clock.start();
  f.advance(0.06);
  f.clock.render();
  assert.deepEqual(f.drawn, []);
  f.advance(0.07);
  f.clock.render();
  assert.deepEqual(f.drawn, [{ column: 0 }]);
});

test('latency fallback works when output timestamps are unavailable or throw', () => {
  for (const getOutputTimestamp of [undefined, () => { throw new Error('Unavailable'); }]) {
    const f = fixture({ context: { baseLatency: 0.01, outputLatency: 0.02, getOutputTimestamp } });
    f.advance(0.1);
    close(f.clock.audibleTime(), 0.07);
  }
});

test('end of file waits for the final step to reach output before finishing', () => {
  const f = fixture({ duration: 0.125, count: 1, context: { outputLatency: 0.02 } });
  f.clock.start();
  f.advance(0.1);
  f.clock.pump();
  assert.equal(f.finished, 0, 'Discovering EOF during lookahead must not stop sound');
  f.advance(0.17);
  f.clock.render();
  assert.deepEqual(f.drawn, [{ column: 0 }]);
  assert.equal(f.finished, 0, 'The output clock is still before the end of the last step');
  f.advance(0.181);
  f.clock.render();
  assert.equal(f.finished, 1);
  assert.equal(f.clock.running, false);
  assert.equal(f.intervals.size, 0);
  assert.equal(f.frames.size, 0);
  f.clock.render();
  assert.equal(f.finished, 1, 'Completion is delivered once, including if finish stops again');
});

test('an empty schedule finishes at its output deadline rather than synchronously', () => {
  const f = fixture({ count: 0 });
  f.clock.start();
  assert.equal(f.finished, 0);
  f.advance(0.034);
  f.clock.render();
  assert.equal(f.finished, 0);
  f.advance(0.036);
  f.clock.render();
  assert.equal(f.finished, 1);
});

test('long stalls rebase future notes without dropping sequence or bursting overdue notes', () => {
  const f = fixture();
  f.clock.start();
  const beforeStall = f.scheduled.length;
  f.advance(0.5);
  f.clock.pump();
  const resumed = f.scheduled.slice(beforeStall);
  close(resumed[0].when, 0.51);
  assert.ok(resumed.every(item => item.when > 0.5), 'Every newly scheduled note is in the future');
  assert.deepEqual(f.scheduled.map(item => item.frame.column), [0, 1, 2, 3, 4, 5, 6]);
  resumed.forEach((item, index) => close(item.when, 0.51 + index * 0.025));
});

test('irregular timer callbacks preserve audio-clock step spacing', () => {
  const f = fixture({ duration: 0.05 });
  f.clock.start();
  for (const seconds of [0.06, 0.115, 0.16]) {
    f.advance(seconds);
    f.clock.pump();
  }
  assert.equal(f.scheduled.length, 5);
  f.scheduled.forEach((item, index) => close(item.when, 0.035 + index * 0.05));
});

test('stop cancels both loops and discards future visual frames', () => {
  const f = fixture();
  f.clock.start();
  f.advance(0.04);
  f.clock.render();
  const displayed = f.clock.lastDisplayed;
  f.clock.stop();
  assert.equal(f.intervals.size, 0);
  assert.equal(f.frames.size, 0);
  f.advance(1);
  f.clock.pump();
  f.clock.render();
  assert.deepEqual(f.drawn, [displayed]);
  assert.equal(f.clock.lastDisplayed, displayed, 'Pause can retrieve the last visible position');
  assert.equal(f.finished, 0, 'Manual pause is not EOF');
});

test('restarting replaces old timers and queued visual positions', () => {
  const f = fixture({ duration: 0.125 });
  f.clock.start();
  f.advance(1);
  f.clock.start();
  assert.equal(f.intervals.size, 1);
  assert.equal(f.frames.size, 1);
  f.clock.render();
  assert.deepEqual(f.drawn, []);
  f.advance(1.04);
  f.clock.render();
  assert.deepEqual(f.drawn, [{ column: 1 }], 'Old queued column zero was discarded');
});
