import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('attribution', () => {
  it('FR-CTX-06 console shows OpenStreetMap attribution', () => {
    const css = readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8');
    const app = readFileSync(fileURLToPath(new URL('../src/App.tsx', import.meta.url)), 'utf8');
    const map = readFileSync(
      fileURLToPath(new URL('../src/pages/live-map.tsx', import.meta.url)),
      'utf8',
    );
    const signIn = readFileSync(
      fileURLToPath(new URL('../src/pages/sign-in.tsx', import.meta.url)),
      'utf8',
    );
    expect(app).toContain('© OpenStreetMap contributors');
    expect(map).toContain('© OpenStreetMap contributors');
    expect(signIn).toContain('© OpenStreetMap contributors');
    expect(css.length).toBeGreaterThan(0);
  });

  it('FR-SIM-07 simulator results are labelled simulation estimate', () => {
    const page = readFileSync(
      fileURLToPath(new URL('../src/pages/simulator.tsx', import.meta.url)),
      'utf8',
    );
    expect(page).toContain('simulation estimate');
  });
});
