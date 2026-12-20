export type ScenarioId = 'replay-nuh' | 'city-red-lights' | 'two-way-road';

export type TriggerKind = 'lead-stop' | 'red-lights' | 'two-way-stop';

export type RoadKind = 'motorway' | 'city' | 'two-way';

export interface Scenario {
  readonly id: ScenarioId;
  readonly startLat: number;
  readonly startLon: number;
  readonly headingDeg: number;
  readonly visibilityM: number;
  readonly durationS: number;
  readonly trigger: TriggerKind;
  readonly roadKind: RoadKind;
  readonly vehicles: number;
  readonly reverseVehicles: number;
  readonly lightCycleS: number;
  readonly lightRedS: number;
}

export const SCENARIO_IDS: readonly ScenarioId[] = [
  'replay-nuh',
  'city-red-lights',
  'two-way-road',
];

export function isScenarioId(value: string): value is ScenarioId {
  return (SCENARIO_IDS as readonly string[]).includes(value);
}
