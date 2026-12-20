/**
 * Tiny YAML reader for the few scenario keys TD 13.2 lists. No YAML library:
 * scenarios only use `key: value` lines, comments, and blank lines.
 */
export function parseSimpleYaml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line.length === 0) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) {
      throw new Error(`scenario yaml: expected key: value, got "${rawLine}"`);
    }
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function yamlNumber(fields: Record<string, string>, key: string, fallback: number): number {
  const raw = fields[key];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`scenario yaml: ${key} is not a number`);
  return n;
}

export function yamlString(fields: Record<string, string>, key: string, fallback: string): string {
  return fields[key] ?? fallback;
}
