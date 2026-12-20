import type { StageConfig } from '@kohra/core/contracts';
import { createIotClient, type KohraIotClient, type TemporaryCredentials } from '@kohra/iot-client';

export interface LiveConnectOpts {
  readonly stage: StageConfig;
  readonly credentials?: TemporaryCredentials;
}

async function connectSim(clientId: string, opts: LiveConnectOpts): Promise<KohraIotClient> {
  const client = createIotClient();
  if (opts.stage.brokerUrl) {
    await client.connect(opts.stage, { clientId });
    return client;
  }
  if (!opts.credentials) {
    throw new Error(
      'live mode: AWS stages need simulator IAM credentials from assumeSimulatorRole',
    );
  }
  await client.connect(opts.stage, {
    auth: { kind: 'iam', clientId, credentials: opts.credentials },
  });
  return client;
}

/** One MQTT connection per equipped vehicle, client id `sim-<n>` (TD 13.2, TD 16.3). */
export async function connectLiveVehicle(
  vehicleIndex: number,
  opts: LiveConnectOpts,
): Promise<KohraIotClient> {
  return connectSim(`sim-${vehicleIndex}`, opts);
}

/** Control connection publishes SimFrame and listens on simctl. Client id `sim-ctl`. */
export async function connectLiveControl(opts: LiveConnectOpts): Promise<KohraIotClient> {
  return connectSim('sim-ctl', opts);
}
