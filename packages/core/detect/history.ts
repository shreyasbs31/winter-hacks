export interface TimedValue {
  readonly tMs: number;
  readonly value: number;
}

export class SlidingMaxWindow {
  private readonly windowMs: number;
  private entries: TimedValue[] = [];
  private head = 0;

  constructor(windowMs: number) {
    this.windowMs = windowMs;
  }

  push(tMs: number, value: number): void {
    this.evict(tMs);
    while (this.entries.length > this.head) {
      const last = this.entries[this.entries.length - 1];
      if (last === undefined || last.value > value) break;
      this.entries.pop();
    }
    this.entries.push({ tMs, value });
  }

  max(nowMs: number): number {
    this.evict(nowMs);
    const first = this.entries[this.head];
    return first === undefined ? 0 : first.value;
  }

  clear(): void {
    this.entries = [];
    this.head = 0;
  }

  private evict(nowMs: number): void {
    while (this.head < this.entries.length) {
      const first = this.entries[this.head];
      if (first === undefined || nowMs - first.tMs <= this.windowMs) break;
      this.head += 1;
    }
    if (this.head > 64 && this.head * 2 >= this.entries.length) {
      this.entries = this.entries.slice(this.head);
      this.head = 0;
    }
  }
}
