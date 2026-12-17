import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, failures, formatReport } from './report';
import { parseRequirements } from './requirements';
import { findTestTitles, type TestTitle } from './tests';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKIP = new Set(['node_modules', '.git', 'cdk.out', 'dist', 'coverage', '.turbo', 'docs']);
const TEST_FILE = /\.(test|spec)\.tsx?$/;

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(path);
    return TEST_FILE.test(entry.name) ? [path] : [];
  });
}

const enforceP0 = process.argv.includes('--enforce-p0');
const requirements = parseRequirements(readFileSync(join(root, 'docs', 'PRD.md'), 'utf8'));
const titles: TestTitle[] = testFiles(root).flatMap((path) =>
  findTestTitles(relative(root, path), readFileSync(path, 'utf8')),
);
const report = buildReport(requirements, titles);
console.log(formatReport(report, enforceP0));
process.exitCode = failures(report, enforceP0) > 0 ? 1 : 0;
