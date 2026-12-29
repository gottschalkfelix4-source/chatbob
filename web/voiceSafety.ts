// Both microphone paths use the same local stop rule. A completed utterance
// extends the inactivity deadline. Only a deliberate action can extend the cap.
const silenceMs = 120_000;
const maxMs = 20 * 60_000;
const noticeMs = 20_000;

export class MicrophoneLimit {
  private readonly origin = Date.now();
  private readonly steady = performance.now();
  private idle = silenceMs;
  private absolute = maxMs;
  private announced = 0;
  private grace = true;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly warn: (seconds: number) => void,
    private readonly expire: () => void,
    private readonly playing: () => boolean,
  ) {
    this.timer = setInterval(() => this.check(), 500);
  }

  // Check both clocks. A sleeping laptop or a backwards system clock must
  // not grant a fresh capture window when the page begins running again.
  private now() {
    return Math.max(Date.now() - this.origin, performance.now() - this.steady);
  }
  private remainingMs() {
    return Math.min(this.idle, this.absolute) - this.now();
  }
  get active() {
    return this.timer !== undefined && this.remainingMs() > 0;
  }

  private show(n: number) {
    if (this.announced === n) return;
    this.announced = n;
    this.warn(n);
  }

  private check() {
    if (this.timer === undefined) return;
    if (!this.active) {
      this.stop();
      this.expire();
      return;
    }
    if (this.playing()) this.activity();
    const left = this.remainingMs();
    this.show(left <= noticeMs ? Math.ceil(left / 1000) : 0);
  }

  activity(confirmed = false) {
    if (!this.active) return false;
    const time = this.now();
    this.idle = time + silenceMs;
    this.grace = true;
    if (confirmed) this.absolute = time + maxMs;
    if (this.remainingMs() > noticeMs) this.show(0);
    return true;
  }

  onset() {
    // Let a sentence that starts near the limit finish. Repeated noises
    // without a final transcript cannot renew this grace period.
    if (!this.active || !this.grace || this.remainingMs() > 60_000) return;
    this.grace = false;
    this.idle = Math.max(this.idle, this.now() + 60_000);
    if (this.remainingMs() > noticeMs) this.show(0);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.show(0);
  }
}
