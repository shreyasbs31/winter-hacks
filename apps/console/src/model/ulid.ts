const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26-character ULID for ResponderEvent `id` (TD 5). */
export function ulid(nowMs: number, random: () => number = Math.random): string {
  let time = Math.max(0, Math.round(nowMs));
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    const idx = time % 32;
    out = (CROCKFORD[idx] ?? '0') + out;
    time = Math.floor(time / 32);
  }
  for (let i = 0; i < 16; i += 1) {
    const idx = Math.floor(random() * 32) % 32;
    out += CROCKFORD[idx] ?? '0';
  }
  return out;
}
