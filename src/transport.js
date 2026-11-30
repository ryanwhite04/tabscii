// Schedule sound against the audio clock; draw cursors only when that sound
// reaches the output. The timer fills a short queue, rather than setting tempo.
export class PlaybackClock {
  constructor({ context, duration, schedule, draw, finish = () => {},
    now = () => performance.now(), timer = globalThis, raf = globalThis }) {
    this.context = context;
    this.duration = duration;
    this.schedule = schedule;
    this.draw = draw;
    this.finish = finish;
    this.now = now;
    this.timer = timer;
    this.raf = raf;
    this.queue = [];
    this.running = false;
    this.endTime = null;
    this.lastDisplayed = undefined;
    this.frameTick = () => {
      this.frameId = undefined;
      this.render();
      if (this.running) this.frameId = this.raf.requestAnimationFrame(this.frameTick);
    };
  }

  start() {
    this.stop();
    this.lastDisplayed = undefined;
    this.endTime = null;
    this.nextTime = this.context.currentTime + 0.035;
    this.running = true;
    this.pump();
    if (!this.running) return;
    this.timerId = this.timer.setInterval(() => this.pump(), 25);
    this.frameId = this.raf.requestAnimationFrame(this.frameTick);
  }

  pump() {
    if (!this.running || this.endTime !== null) return;
    const currentTime = this.context.currentTime;
    // After a long main-thread stall, keep the remaining musical sequence and
    // give its next note a small lead. Never play a burst of overdue columns.
    if (this.nextTime < currentTime) this.nextTime = currentTime + 0.01;
    const horizon = currentTime + 0.1;
    while (this.running && this.nextTime < horizon) {
      const when = this.nextTime;
      const frame = this.schedule(when);
      if (!this.running) return;
      if (frame === null) {
        this.endTime = when;
        return;
      }
      this.queue.push({ when, frame });
      const seconds = Number(this.duration());
      this.nextTime += Number.isFinite(seconds) && seconds > 0 ? seconds : 0.125;
    }
  }

  audibleTime() {
    const currentTime = this.context.currentTime;
    let timestamp;
    try { timestamp = this.context.getOutputTimestamp?.(); } catch { /* Older implementations can lack timestamps. */ }
    if (timestamp && Number.isFinite(timestamp.contextTime) && timestamp.contextTime >= 0 &&
      Number.isFinite(timestamp.performanceTime) && timestamp.performanceTime > 0) {
      const time = timestamp.contextTime + (this.now() - timestamp.performanceTime) / 1000;
      if (Number.isFinite(time)) return Math.max(0, Math.min(currentTime, time));
    }
    const latency = value => Number.isFinite(value) && value > 0 ? value : 0;
    return Math.max(0, currentTime - latency(this.context.baseLatency) - latency(this.context.outputLatency));
  }

  render() {
    if (!this.running) return;
    const audibleTime = this.audibleTime();
    let latest;
    while (this.queue.length && this.queue[0].when <= audibleTime) latest = this.queue.shift();
    if (latest) {
      this.lastDisplayed = latest.frame;
      this.draw(latest.frame);
    }
    if (this.running && this.endTime !== null && audibleTime >= this.endTime) {
      this.stop();
      this.finish();
    }
  }

  stop() {
    this.running = false;
    if (this.timerId !== undefined) this.timer.clearInterval(this.timerId);
    if (this.frameId !== undefined) this.raf.cancelAnimationFrame(this.frameId);
    this.timerId = undefined;
    this.frameId = undefined;
    this.queue.length = 0;
  }
}

export default PlaybackClock;
