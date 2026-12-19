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

/** The two unauthenticated Cognito calls of TD 12.4. Tests pass a fake. */
export interface CognitoIdentityApi {
  getId(identityPoolId: string): Promise<string>;
  getCredentialsForIdentity(identityId: string): Promise<TemporaryCredentials>;
}

const noAmbientCredentials = (): Promise<never> =>
  Promise.reject(
    new Error('@kohra/iot-client: Cognito GetId and GetCredentialsForIdentity are unsigned'),
  );

/**
 * GetId and GetCredentialsForIdentity need no signing for unauthenticated identities (TD 12.4).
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
    async getId(identityPoolId) {
      const out = await client.send(new GetIdCommand({ IdentityPoolId: identityPoolId }));
      if (!out.IdentityId) throw new Error('@kohra/iot-client: GetId returned no IdentityId');
      return out.IdentityId;
    },
    async getCredentialsForIdentity(identityId) {
      const out = await client.send(
        new GetCredentialsForIdentityCommand({ IdentityId: identityId }),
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
