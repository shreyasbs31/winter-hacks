import {
  CognitoIdentityClient,
  GetCredentialsForIdentityCommand,
  GetIdCommand,
} from '@aws-sdk/client-cognito-identity';

export interface TemporaryCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** ms since the epoch */
  expiration: number;
}

/** Cognito Identity calls of TD 12.4. Tests pass a fake. Logins are set for console users. */
export interface CognitoIdentityApi {
  getId(identityPoolId: string, logins?: Readonly<Record<string, string>>): Promise<string>;
  getCredentialsForIdentity(
    identityId: string,
    logins?: Readonly<Record<string, string>>,
  ): Promise<TemporaryCredentials>;
}

const noAmbientCredentials = (): Promise<never> =>
  Promise.reject(
    new Error('@kohra/iot-client: Cognito GetId and GetCredentialsForIdentity are unsigned'),
  );

/**
 * GetId and GetCredentialsForIdentity need no signing for unauthenticated identities, and the
 * console's authenticated calls send the user-pool token in Logins rather than AWS keys (TD 12.4).
 * Every setting the Node SDK would otherwise look up in the environment or `~/.aws` is given here,
 * so an AWS profile or access key on the machine is never read or used. One attempt per call: the
 * client's reconnect backoff is the only retry.
 */
export function createCognitoClient(region: string): CognitoIdentityClient {
  return new CognitoIdentityClient({
    region,
    credentials: noAmbientCredentials,
    defaultsMode: 'standard',
    maxAttempts: 1,
    retryMode: 'standard',
    useFipsEndpoint: false,
    useDualstackEndpoint: false,
    ignoreConfiguredEndpointUrls: true,
    authSchemePreference: [],
    userAgentAppId: () => Promise.resolve(undefined),
  });
}

export function cognitoIdentityApi(client: CognitoIdentityClient): CognitoIdentityApi {
  return {
    async getId(identityPoolId, logins) {
      const out = await client.send(
        new GetIdCommand({
          IdentityPoolId: identityPoolId,
          ...(logins === undefined ? {} : { Logins: { ...logins } }),
        }),
      );
      if (!out.IdentityId) throw new Error('@kohra/iot-client: GetId returned no IdentityId');
      return out.IdentityId;
    },
    async getCredentialsForIdentity(identityId, logins) {
      const out = await client.send(
        new GetCredentialsForIdentityCommand({
          IdentityId: identityId,
          ...(logins === undefined ? {} : { Logins: { ...logins } }),
        }),
      );
      const c = out.Credentials;
      if (!c?.AccessKeyId || !c.SecretKey || !c.SessionToken || !c.Expiration) {
        throw new Error(
          '@kohra/iot-client: GetCredentialsForIdentity returned incomplete credentials',
        );
      }
      return {
        accessKeyId: c.AccessKeyId,
        secretAccessKey: c.SecretKey,
        sessionToken: c.SessionToken,
        expiration: c.Expiration.getTime(),
      };
    },
  };
}
