import { Hz, type Hz as HzType } from '@kohra/core/contracts';

const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function crockford(n: number, width: number): string {
  let x = Math.max(0, Math.floor(n));
  let out = '';
  for (let i = 0; i < width; i += 1) {
    out = (ALPH[x % 32] ?? '0') + out;
    x = Math.floor(x / 32);
  }
  return out;
}

/** Deterministic 26-char hazard ids so a seed replays the same events. */
export function simHz(seed: number, vehicle: number, counter: number): HzType {
  const raw = `01SIM${crockford(seed, 6)}${crockford(vehicle, 3)}${crockford(counter, 8)}`;
  return Hz.parse(raw.padEnd(26, '0').slice(0, 26));
}
