import { createHash } from 'node:crypto';

/** Stable JSON so two equal clusters compare equal whatever the key order. */
export function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canon(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const body = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canon(record[key])}`)
      .join(',');
    return `{${body}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function snapshotHash(snapshot: unknown): string {
  return createHash('sha256').update(canon(snapshot)).digest('hex');
}
