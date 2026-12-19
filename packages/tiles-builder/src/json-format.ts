const PRETTIER_PRINT_WIDTH = 100;

function fitsOnLine(prefixLen: number, text: string, trail: number): boolean {
  return !text.includes('\n') && prefixLen + text.length + trail <= PRETTIER_PRINT_WIDTH;
}

function formatJsonValue(value: unknown, depth: number, prefixLen: number, trail: number): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 'null' : serialized;
  }

  const indent = '  '.repeat(depth);
  const childIndent = '  '.repeat(depth + 1);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const flatItems = value.map((item) => formatJsonValue(item, depth + 1, childIndent.length, 0));
    const single = `[${flatItems.join(', ')}]`;
    if (fitsOnLine(prefixLen, single, trail)) {
      return single;
    }
    const items = value.map((item, index) =>
      formatJsonValue(item, depth + 1, childIndent.length, index === value.length - 1 ? 0 : 1),
    );
    return `[\n${items.map((item) => `${childIndent}${item}`).join(',\n')}\n${indent}]`;
  }

  const entries = Object.entries(value).filter(([, entryVal]) => entryVal !== undefined);
  if (entries.length === 0) return '{}';

  const flatPairs = entries.map(([key, entryVal]) => {
    const keyPart = `${JSON.stringify(key)}: `;
    const valStr = formatJsonValue(entryVal, depth + 1, childIndent.length + keyPart.length, 0);
    return `${keyPart}${valStr}`;
  });
  const single = `{ ${flatPairs.join(', ')} }`;
  if (fitsOnLine(prefixLen, single, trail)) {
    return single;
  }

  const pairs = entries.map(([key, entryVal], index) => {
    const keyPart = `${JSON.stringify(key)}: `;
    const valStr = formatJsonValue(
      entryVal,
      depth + 1,
      childIndent.length + keyPart.length,
      index === entries.length - 1 ? 0 : 1,
    );
    return `${keyPart}${valStr}`;
  });
  return `{\n${pairs.map((pair) => `${childIndent}${pair}`).join(',\n')}\n${indent}}`;
}

/** Serializes JSON matching the repository Prettier configuration (`printWidth: 100`, LF). */
export function formatPrettierJson(value: unknown): string {
  return `${formatJsonValue(value, 0, 0, 0)}\n`;
}
