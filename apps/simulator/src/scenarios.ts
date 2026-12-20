import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '@kohra/core/contracts';
import { parseSimpleYaml, yamlNumber, yamlString } from './yaml';
import {
  isScenarioId,
  type RoadKind,
  type Scenario,
  type ScenarioId,
  type TriggerKind,
} from './scenario';

const here = dirname(fileURLToPath(import.meta.url));
const scenarioDir = join(here, '..', 'scenarios');

function asTrigger(value: string): TriggerKind {
  if (value === 'lead-stop' || value === 'red-lights' || value === 'two-way-stop') return value;
  throw new Error(`unknown trigger ${value}`);
}

function asRoadKind(value: string): RoadKind {
  if (value === 'motorway' || value === 'city' || value === 'two-way') return value;
  throw new Error(`unknown roadKind ${value}`);
}

function fromYaml(id: ScenarioId): Scenario {
  const fields = parseSimpleYaml(readFileSync(join(scenarioDir, `${id}.yaml`), 'utf8'));
  const yamlId = yamlString(fields, 'id', id);
  if (yamlId !== id) throw new Error(`scenario file ${id}.yaml has id ${yamlId}`);
  const visibilityM = id === 'replay-nuh' ? config.sim.replayVisM : config.vis.defaultM;
  return {
    id,
    startLat: yamlNumber(fields, 'startLat', 28.11291),
    startLon: yamlNumber(fields, 'startLon', 77.14283),
    headingDeg: yamlNumber(fields, 'headingDeg', 0),
    visibilityM,
    durationS: yamlNumber(fields, 'durationS', 50),
    trigger: asTrigger(yamlString(fields, 'trigger', 'lead-stop')),
    roadKind: asRoadKind(yamlString(fields, 'roadKind', 'motorway')),
    vehicles: id === 'replay-nuh' ? config.sim.vehicles : yamlNumber(fields, 'vehicles', 8),
    reverseVehicles: yamlNumber(fields, 'reverseVehicles', 0),
    lightCycleS: yamlNumber(fields, 'lightCycleS', 40),
    lightRedS: yamlNumber(fields, 'lightRedS', 20),
  };
}

export function loadScenario(id: string): Scenario {
  if (!isScenarioId(id)) {
    throw new Error(
      `unknown scenario ${id}; P0 scenarios: replay-nuh, city-red-lights, two-way-road`,
    );
  }
  return fromYaml(id);
}

/** Typed scenario objects (same values as the YAML files). */
export const replayNuh: Scenario = {
  id: 'replay-nuh',
  startLat: 28.11291,
  startLon: 77.14283,
  headingDeg: 186,
  visibilityM: config.sim.replayVisM,
  durationS: 50,
  trigger: 'lead-stop',
  roadKind: 'motorway',
  vehicles: config.sim.vehicles,
  reverseVehicles: 0,
  lightCycleS: 40,
  lightRedS: 20,
};

export const cityRedLights: Scenario = {
  id: 'city-red-lights',
  startLat: 18.48896,
  startLon: 73.81444,
  headingDeg: 321,
  visibilityM: config.vis.defaultM,
  durationS: 70,
  trigger: 'red-lights',
  roadKind: 'city',
  vehicles: 8,
  reverseVehicles: 0,
  lightCycleS: 40,
  lightRedS: 22,
};

export const twoWayRoad: Scenario = {
  id: 'two-way-road',
  startLat: 28.12033,
  startLon: 77.13068,
  headingDeg: 179,
  visibilityM: config.vis.defaultM,
  durationS: 45,
  trigger: 'two-way-stop',
  roadKind: 'two-way',
  vehicles: 8,
  reverseVehicles: 8,
  lightCycleS: 40,
  lightRedS: 20,
};
