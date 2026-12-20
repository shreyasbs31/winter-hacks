export interface CliArgs {
  readonly tracesDir: string;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const args = argv.filter((arg) => arg !== '--');
  let tracesDir = 'tools/traces';
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--traces') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error('--traces requires a directory');
      }
      tracesDir = value;
      i += 1;
      continue;
    }
    if (arg !== undefined && arg.startsWith('--')) {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return { tracesDir };
}
