import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '@kohra/core/contracts';

export const SIMULATION_ESTIMATE = 'simulation estimate';

export interface SeedRow {
  readonly scenario: string;
  readonly adoption: number;
  readonly seed: number;
  readonly collisions: number;
  readonly meanImpactMs: number;
  readonly stoppedSafely: number;
  readonly meanLeadTimeS: number;
  readonly meanAlertLatencyMs: number;
  readonly clusters: number;
}

export interface BatchTable {
  readonly label: typeof SIMULATION_ESTIMATE;
  readonly scenario: string;
  readonly seeds: number;
  readonly parameters: typeof config.sim;
  readonly rows: readonly SeedRow[];
  readonly byAdoption: readonly {
    readonly adoption: number;
    readonly runs: number;
    readonly meanCollisions: number;
    readonly meanImpactMs: number;
    readonly meanStoppedSafely: number;
    readonly meanLeadTimeS: number;
    readonly meanAlertLatencyMs: number;
  }[];
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function buildTable(scenario: string, seeds: number, rows: readonly SeedRow[]): BatchTable {
  const byAdoption = config.sim.adoptionLevels.map((adoption) => {
    const group = rows.filter((row) => row.adoption === adoption);
    return {
      adoption,
      runs: group.length,
      meanCollisions: mean(group.map((r) => r.collisions)),
      meanImpactMs: mean(group.map((r) => r.meanImpactMs)),
      meanStoppedSafely: mean(group.map((r) => r.stoppedSafely)),
      meanLeadTimeS: mean(group.map((r) => r.meanLeadTimeS)),
      meanAlertLatencyMs: mean(group.map((r) => r.meanAlertLatencyMs)),
    };
  });
  return {
    label: SIMULATION_ESTIMATE,
    scenario,
    seeds,
    parameters: config.sim,
    rows,
    byAdoption,
  };
}

export function toCsv(table: BatchTable): string {
  const header = [
    'label',
    'scenario',
    'adoption',
    'seed',
    'collisions',
    'meanImpactMs',
    'stoppedSafely',
    'meanLeadTimeS',
    'meanAlertLatencyMs',
    'clusters',
  ].join(',');
  const lines = table.rows.map((row) =>
    [
      SIMULATION_ESTIMATE,
      row.scenario,
      row.adoption,
      row.seed,
      row.collisions,
      row.meanImpactMs.toFixed(3),
      row.stoppedSafely,
      row.meanLeadTimeS.toFixed(3),
      row.meanAlertLatencyMs.toFixed(1),
      row.clusters,
    ].join(','),
  );
  return [`# ${SIMULATION_ESTIMATE}`, header, ...lines].join('\n');
}

export function formatSummary(table: BatchTable): string {
  const lines = [
    `KOHRA simulator — ${SIMULATION_ESTIMATE}`,
    `scenario ${table.scenario}, ${table.seeds} seeds per adoption`,
    'adoption  runs  collisions  impact_m/s  stopped_safely  lead_s  latency_ms',
  ];
  for (const row of table.byAdoption) {
    lines.push(
      `${String(row.adoption).padStart(8)}  ${String(row.runs).padStart(4)}  ${row.meanCollisions.toFixed(2).padStart(10)}  ${row.meanImpactMs.toFixed(2).padStart(10)}  ${row.meanStoppedSafely.toFixed(2).padStart(14)}  ${row.meanLeadTimeS.toFixed(1).padStart(6)}  ${row.meanAlertLatencyMs.toFixed(0).padStart(10)}`,
    );
  }
  lines.push(`label: ${SIMULATION_ESTIMATE}`);
  return lines.join('\n');
}

export function writeOutputs(outDir: string, table: BatchTable): { json: string; csv: string } {
  mkdirSync(outDir, { recursive: true });
  const jsonPath = join(outDir, `${table.scenario}-batch.json`);
  const csvPath = join(outDir, `${table.scenario}-batch.csv`);
  writeFileSync(jsonPath, `${JSON.stringify(table, null, 2)}\n`);
  writeFileSync(csvPath, `${toCsv(table)}\n`);
  return { json: jsonPath, csv: csvPath };
}

export function rowFromRun(result: {
  readonly scenario: string;
  readonly adoption: number;
  readonly seed: number;
  readonly collisions: number;
  readonly impactSpeedsMs: readonly number[];
  readonly stoppedSafely: number;
  readonly warningLeadTimesS: readonly number[];
  readonly alertLatenciesMs: readonly number[];
  readonly clusterCount: number;
}): SeedRow {
  return {
    scenario: result.scenario,
    adoption: result.adoption,
    seed: result.seed,
    collisions: result.collisions,
    meanImpactMs: mean(result.impactSpeedsMs),
    stoppedSafely: result.stoppedSafely,
    meanLeadTimeS: mean(result.warningLeadTimesS),
    meanAlertLatencyMs: mean(result.alertLatenciesMs),
    clusters: result.clusterCount,
  };
}
