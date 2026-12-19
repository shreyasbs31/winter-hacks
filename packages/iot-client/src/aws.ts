import { config, type StageConfig } from '@kohra/core/contracts';
import {
  cognitoIdentityApi,
  createCognitoClient,
  type CognitoIdentityApi,
  type TemporaryCredentials,
} from './cognito';
import type { IdentityStore } from './identity-store';
import { presignIotUrl } from './presign';

export interface AwsTarget {
  stage: string;
  region: string;
  identityPoolId: string;
  iotEndpoint: string;
}

/** A stage without `brokerUrl` must name its identity pool and IoT endpoint (TD 12.4, TD 12.6). */
export function awsTarget(stage: StageConfig): AwsTarget {
  const { identityPoolId, iotEndpoint } = stage;
  if (!identityPoolId || !iotEndpoint) {
    const missing = [!identityPoolId && 'identityPoolId', !iotEndpoint && 'iotEndpoint'].filter(
      Boolean,
    );
    throw new Error(
      `@kohra/iot-client: stage "${stage.stage}" has no brokerUrl and no ${missing.join(' or ')}; set it in stages/${stage.stage}.json (TD 12.4)`,
    );
  }
  return { stage: stage.stage, region: stage.region, identityPoolId, iotEndpoint };
}

export interface AwsDeps {
  cognito?: CognitoIdentityApi;
  now?: () => number;
}

/** Cognito identity, short-lived credentials and the presigned URL for one identity pool. */
export interface AwsSession {
  readonly target: AwsTarget;
  /** Refreshes credentials when needed, then presigns the URL the next socket opens with. Returns the identity id. */
  prepare(): Promise<string>;
  /** For mqtt.js `transformWsUrl`, which is synchronous: the URL signed by the last `prepare()`. */
  signedUrl(): string;
}

export function createAwsSession(
  target: AwsTarget,
  store: IdentityStore,
  deps: AwsDeps = {},
): AwsSession {
  const now = deps.now ?? Date.now;
  const refreshMs = config.reconnect.credRefreshBeforeExpiryMin * 60_000;
  let cognito = deps.cognito;
  let identityId: string | undefined;
  let credentials: TemporaryCredentials | undefined;
  let url: string | undefined;

  const api = (): CognitoIdentityApi =>
    (cognito ??= cognitoIdentityApi(createCognitoClient(target.region)));

  /** GetId only when the store holds no id. A store that fails costs persistence, not the connection. */
  const identity = async (): Promise<string> => {
    if (identityId) return identityId;
    const stored = await store.get().catch(() => undefined);
    if (stored) return (identityId = stored);
    const fresh = await api().getId(target.identityPoolId);
    await store.set(fresh).catch(() => undefined);
    return (identityId = fresh);
  };

  const fresh = async (id: string): Promise<TemporaryCredentials> => {
    if (credentials && credentials.expiration - now() > refreshMs) return credentials;
    credentials = await api().getCredentialsForIdentity(id);
    return credentials;
  };

  return {
    target,
    async prepare() {
      const id = await identity();
      const c = await fresh(id);
      url = await presignIotUrl({ host: target.iotEndpoint, region: target.region, ...c, now });
      return id;
    },
    signedUrl() {
      if (!url)
        throw new Error('@kohra/iot-client: no presigned URL; prepare() runs before every open');
      return url;
    },
  };
}
