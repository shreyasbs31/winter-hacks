export interface ClockPort {
  nowMs(): number;
}

export function createClockAdapter(): ClockPort {
  return { nowMs: () => Date.now() };
}
