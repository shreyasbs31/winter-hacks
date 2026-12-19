import { z } from 'zod';

/** Stage names: shared `dev`, `demo`, personal `sbx-<name>`, and `local` (aedes). TD 15.2. */
export const StageName = z.string().regex(/^(dev|demo|local|sbx-[a-z][a-z0-9]*)$/);
export type StageName = z.infer<typeof StageName>;

/**
 * Public per-stage values read at build time (TD 12.6, TD 15.1 Edge, BP 3 step 8).
 * Values that exist only after a stack deploys are null until Shreyas fills them in.
 * Key names are provisional (OPEN_QUESTIONS Q38).
 */
export const StageConfig = z.strictObject({
  stage: StageName,
  region: z.literal('ap-south-1'),
  identityPoolId: z.string().min(1).nullable(),
  iotEndpoint: z.string().min(1).nullable(),
  userPoolId: z.string().min(1).nullable(),
  userPoolClientId: z.string().min(1).nullable(),
  webOrigin: z.url().nullable(),
  testAreas: z.boolean(),
  simulation: z.boolean(),
  visibilityApiDomain: z.string().min(1).nullable(),
  incidentApiDomain: z.string().min(1).nullable(),
  /** Local stage only: WebSocket URL of the aedes broker started by `pnpm mock`. */
  brokerUrl: z.url().optional(),
  /** Amazon Location map key (TD 12.8); public by design, restricted to map tiles and origins. */
  mapKey: z.string().min(1).optional(),
});
export type StageConfig = z.infer<typeof StageConfig>;
