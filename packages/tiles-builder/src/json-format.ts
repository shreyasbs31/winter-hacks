const PRETTIER_PRINT_WIDTH = 100;

function formatJsonValue(value: unknown, depth: number, prefixLen: number): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 'null' : serialized;
  }

  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => formatJsonValue(item, depth + 1, childIndent.length));
    const single = `[${items.join(', ')}]`;
    if (!single.includes('\n') && prefixLen + single.length <= PRETTIER_PRINT_WIDTH) {
      return single;
    }
    return `[\n${items.map((item) => `${childIndent}${item}`).join(',\n')}\n${indent}]`;
  }

  const entries = Object.entries(value).filter(([, entryVal]) => entryVal !== undefined);
  if (entries.length === 0) return '{}';

  const pairs = entries.map(([key, entryVal]) => {
    const keyPart = `${JSON.stringify(key)}: `;
    const valStr = formatJsonValue(entryVal, depth + 1, childIndent.length + keyPart.length);
    return `${keyPart}${valStr}`;
  });

  const single = `{ ${pairs.join(', ')} }`;
  if (!single.includes('\n') && prefixLen + single.length <= PRETTIER_PRINT_WIDTH) {
    return single;
  }
  return `{\n${pairs.map((pair) => `${childIndent}${pair}`).join(',\n')}\n${indent}}`;
}

/** Serializes JSON matching the repository Prettier configuration (`printWidth: 100`, LF). */
export function formatPrettierJson(value: unknown): string {
  return `${formatJsonValue(value, 0, 0)}\n`;
}
