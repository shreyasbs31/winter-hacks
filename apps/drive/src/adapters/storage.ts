import { createStore, del, get, update } from 'idb-keyval';
import { Event } from '@kohra/core/contracts';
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
      ]),
    ),
  })
  .partial();

function restore(value: unknown): PersistedDriveData {
  return { ...Defaults, ...Stored.parse(value ?? {}) };
}

export function createStorageAdapter(): StoragePort {
  const store = createStore('kohra-drive', 'session');
  let memory = Defaults;
  const save = async (patch: Partial<PersistedDriveData>) => {
    memory = { ...memory, ...patch };
    await update<unknown>('data', (previous) => ({ ...restore(previous), ...patch }), store).catch(
      () => undefined,
    );
  };
  return {
    async loadAll() {
      try {
        memory = restore(await get<unknown>('data', store));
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
    async wipeAll() {
      await del('data', store);
      memory = Defaults;
    },
  };
}
