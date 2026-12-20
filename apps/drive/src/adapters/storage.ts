import { createStore, del, get, update } from 'idb-keyval';
import {
  Event,
  Gh5,
  Hz,
  HzPayload,
  RoadClass,
  TileCluster,
  TileState,
} from '@kohra/core/contracts';
import { z } from 'zod';
import type { PersistedDriveData, StoragePort } from '../engine';

const Defaults: PersistedDriveData = {
  consent: null,
  onboarded: false,
  locale: 'en-IN',
  profile: 'CAR',
  visibilitySetting: 'auto',
  contacts: [],
  outbox: [],
  serverOffsetMs: 0,
  driveSession: null,
  debugEnabled: false,
  traces: [],
  hazardCache: { clusters: [], fast: [] },
};
const Timestamp = z.number().nonnegative();
const Gps = z.object({
  lat: z.number(),
  lon: z.number(),
  accM: z.number(),
  speedMs: z.number().nullable(),
  headingDeg: z.number().nullable(),
  tMs: Timestamp,
  sim: z.boolean().optional(),
});
const Motion = z.object({
  axMs2: z.number(),
  ayMs2: z.number(),
  azMs2: z.number(),
  gxDegS: z.number(),
  gyDegS: z.number(),
  gzDegS: z.number(),
  tMs: Timestamp,
});
const Stored = z
  .object({
    consent: z.object({ version: z.number(), acceptedAtMs: Timestamp }).nullable(),
    onboarded: z.boolean(),
    locale: z.enum(['en-IN', 'hi-IN']),
    profile: z.enum(['CAR', 'HEAVY']),
    visibilitySetting: z.literal(['auto', 500, 200, 100, 50, 25]),
    contacts: z.array(z.string()),
    outbox: z.array(
      z.object({
        topic: z.string(),
        event: Event,
        queuedAtMs: Timestamp,
      }),
    ),
    serverOffsetMs: z.number(),
    driveSession: z.object({ startedAtMs: Timestamp, updatedAtMs: Timestamp }).nullable(),
    debugEnabled: z.boolean(),
    traces: z.array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('gps'), tMs: Timestamp, data: Gps }),
        z.object({ kind: z.literal('motion'), tMs: Timestamp, data: Motion }),
        z.object({ kind: z.literal('hz'), tMs: Timestamp, data: HzPayload }),
        z.object({ kind: z.literal('state'), tMs: Timestamp, data: TileState }),
      ]),
    ),
    hazardCache: z.object({
      clusters: z.array(
        z.object({
          cluster: TileCluster,
          home: Gh5,
          receivedAtMs: Timestamp,
        }),
      ),
      fast: z.array(
        z.object({
          id: Hz,
          home: Gh5,
          gh5: Gh5,
          type: z.enum(['HARD_BRAKE', 'STOPPED', 'CRASH', 'TEAM']),
          gradual: z.boolean(),
          lat: z.number(),
          lon: z.number(),
          way: z.number().nullable(),
          dir: z.union([z.literal(1), z.literal(-1)]).nullable(),
          layer: z.number().nullable(),
          cls: RoadClass.nullable(),
          s: z.number().nullable(),
          hdg: z.number().nullable(),
          eventTMs: Timestamp,
          receivedAtMs: Timestamp,
          updatedAtMs: Timestamp,
          expiresAtMs: Timestamp,
        }),
      ),
    }),
  })
  .partial();

export function restorePersistedDriveData(value: unknown): PersistedDriveData {
  const parsed = Stored.parse(value ?? {});
  return {
    consent: parsed.consent ?? Defaults.consent,
    onboarded: parsed.onboarded ?? Defaults.onboarded,
    locale: parsed.locale ?? Defaults.locale,
    profile: parsed.profile ?? Defaults.profile,
    visibilitySetting: parsed.visibilitySetting ?? Defaults.visibilitySetting,
    contacts: parsed.contacts ?? Defaults.contacts,
    outbox: parsed.outbox ?? Defaults.outbox,
    serverOffsetMs: parsed.serverOffsetMs ?? Defaults.serverOffsetMs,
    driveSession: parsed.driveSession ?? Defaults.driveSession,
    debugEnabled: parsed.debugEnabled ?? Defaults.debugEnabled,
    traces: parsed.traces ?? Defaults.traces,
    hazardCache: parsed.hazardCache ?? Defaults.hazardCache,
  };
}

export function createStorageAdapter(): StoragePort {
  const store = createStore('kohra-drive', 'session');
  let memory = Defaults;
  const save = async (patch: Partial<PersistedDriveData>) => {
    memory = { ...memory, ...patch };
    await update<unknown>(
      'data',
      (previous) => ({ ...restorePersistedDriveData(previous), ...patch }),
      store,
    ).catch(() => undefined);
  };
  return {
    async loadAll() {
      try {
        memory = restorePersistedDriveData(await get<unknown>('data', store));
      } catch {
        // Keep the current session usable when IndexedDB is unavailable.
      }
      return memory;
    },
    saveConsent: (consent) => save({ consent }),
    saveOnboarding: (onboarded, locale, profile) => save({ onboarded, locale, profile }),
    saveLocale: (locale) => save({ locale }),
    saveProfile: (profile) => save({ profile }),
    saveVisibilitySetting: (visibilitySetting) => save({ visibilitySetting }),
    saveContacts: (contacts) => save({ contacts }),
    saveOutbox: (outbox) => save({ outbox }),
    saveServerOffset: (serverOffsetMs) => save({ serverOffsetMs }),
    saveDriveSession: (driveSession) => save({ driveSession }),
    saveDebugEnabled: (debugEnabled) => save({ debugEnabled }),
    saveTraces: (traces) => save({ traces }),
    saveHazardCache: (hazardCache) => save({ hazardCache }),
    async wipeAll() {
      await del('data', store);
      memory = Defaults;
    },
  };
}
