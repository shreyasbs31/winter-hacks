import { runBuild } from './runner';

export interface ParsedCliArgs {
  readonly areas: string[];
  readonly hasExplicitAreas: boolean;
  readonly fetch: boolean;
  readonly endpoint?: string;
  readonly dataDir?: string;
  readonly builtIso?: string;
  readonly force: boolean;
  readonly help: boolean;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const areas: string[] = [];
  let hasExplicitAreas = false;
  let fetch = false;
  let endpoint: string | undefined;
  let dataDir: string | undefined;
  let builtIso: string | undefined;
  let force = false;
  let help = false;

  const readValue = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (!next || next.startsWith('-')) {
      throw new Error(`Flag ${flag} requires a value`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || token === '--') continue;

    if (token === '--help' || token === '-h') {
      help = true;
    } else if (token === '--fetch') {
      fetch = true;
    } else if (token === '--force') {
      force = true;
    } else if (token === '--areas' || token === '--area') {
      hasExplicitAreas = true;
      const val = readValue(i, token);
      i += 1;
      for (const part of val.split(/[,\s]+/)) {
        const trimmed = part.trim();
        if (trimmed.length > 0) areas.push(trimmed);
      }
    } else if (token.startsWith('--areas=')) {
      hasExplicitAreas = true;
      const val = token.slice('--areas='.length);
      for (const part of val.split(/[,\s]+/)) {
        const trimmed = part.trim();
        if (trimmed.length > 0) areas.push(trimmed);
      }
    } else if (token === '--endpoint') {
      endpoint = readValue(i, token);
      i += 1;
    } else if (token.startsWith('--endpoint=')) {
      endpoint = token.slice('--endpoint='.length);
    } else if (token === '--data-dir') {
      dataDir = readValue(i, token);
      i += 1;
    } else if (token.startsWith('--data-dir=')) {
      dataDir = token.slice('--data-dir='.length);
    } else if (token === '--built') {
      builtIso = readValue(i, token);
      i += 1;
    } else if (token.startsWith('--built=')) {
      builtIso = token.slice('--built='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return {
    areas: [...new Set(areas)],
    hasExplicitAreas,
    fetch,
    endpoint,
    dataDir,
    builtIso,
    force,
    help,
  };
}

function usageText(): string {
  return [
    'Usage: tiles-builder [--areas manipal,nuh,yamuna,noida,greater-noida,delhi,pune] [--fetch] [--endpoint URL] [--data-dir PATH] [--built ISO] [--force]',
    '  --areas     Comma-separated area names from data/areas.json (defaults to all areas)',
    '  --fetch     Fetch fresh Overpass data into data/raw/<area>.json before compiling',
    '  --endpoint  Overpass API endpoint URL',
    '  --data-dir  Data directory containing areas.json, stop-overrides.json, raw/, tiles/v1/',
    '  --built     Override built ISO-8601 timestamp',
    '  --force     Rewrite tile JSON files even when unchanged',
  ].join('\n');
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(usageText());
    return 0;
  }

  const summary = await runBuild({
    dataDir: args.dataDir,
    areas: args.hasExplicitAreas ? args.areas : undefined,
    fetch: args.fetch,
    endpoint: args.endpoint,
    builtIso: args.builtIso,
    ifChangedOnly: !args.hasExplicitAreas && !args.fetch && !args.force,
  });

  const status = summary.written ? 'Built' : 'Verified up-to-date';
  console.log(
    `[tiles-builder] ${status} ${summary.tiles.length} tiles for [${summary.selectedAreas.join(', ')}] (osm=${summary.index.osm}, built=${summary.index.built})`,
  );
  for (const tile of summary.tiles) {
    console.log(
      `  - ${tile.gh5}.json: ${tile.ways} ways, ${tile.stops} stops, ${tile.gzipBytes} B gzip (${tile.bytes} B raw)`,
    );
  }
  return 0;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'));

if (isEntrypoint) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error('[tiles-builder] Error:', err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
