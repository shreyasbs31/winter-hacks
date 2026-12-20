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
  /** Console: Cognito user-pool Logins map. Drivers leave this unset. */
  logins?: Readonly<Record<string, string>>;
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
  const logins = deps.logins;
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
    const freshId = await api().getId(target.identityPoolId, logins);
    await store.set(freshId).catch(() => undefined);
    return (identityId = freshId);
  };

  const fresh = async (id: string): Promise<TemporaryCredentials> => {
    if (credentials && credentials.expiration - now() > refreshMs) return credentials;
    credentials = await api().getCredentialsForIdentity(id, logins);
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

/**
 * Simulator live mode: IAM credentials for `kohra-simulator-<stage>`, client id `sim-*` (TD 16.3).
 * The caller supplies credentials; this package never reads `~/.aws`.
 */
export function createIamSession(
  target: AwsTarget,
  clientId: string,
  credentials: TemporaryCredentials,
  now: () => number = Date.now,
): AwsSession {
  let url: string | undefined;
  return {
    target,
    async prepare() {
      if (credentials.expiration <= now()) {
        throw new Error('@kohra/iot-client: simulator IAM credentials have expired');
      }
      url = await presignIotUrl({
        host: target.iotEndpoint,
        region: target.region,
        ...credentials,
        now,
      });
      return clientId;
    },
    signedUrl() {
      if (!url)
        throw new Error('@kohra/iot-client: no presigned URL; prepare() runs before every open');
      return url;
    },
  };
}

/** Cognito Identity provider key for a user-pool token (TD 13.1). */
export function userPoolLogins(
  region: string,
  userPoolId: string,
  idToken: string,
): Readonly<Record<string, string>> {
  return { [`cognito-idp.${region}.amazonaws.com/${userPoolId}`]: idToken };
}
