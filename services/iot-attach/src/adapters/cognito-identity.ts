import {
  CognitoIdentityClient,
  GetIdCommand,
  type GetIdCommandOutput,
} from '@aws-sdk/client-cognito-identity';
import { isCognitoIdentityId } from '../domain/attach';

export interface CognitoIdentityResolver {
  resolve(idToken: string): Promise<string | null>;
}

interface CognitoIdentityClientPort {
  send(command: GetIdCommand): Promise<Pick<GetIdCommandOutput, 'IdentityId'>>;
}

export function createCognitoIdentityResolver({
  identityPoolId,
  userPoolId,
  client = new CognitoIdentityClient({ region: 'ap-south-1' }),
}: {
  readonly identityPoolId: string;
  readonly userPoolId: string;
  readonly client?: CognitoIdentityClientPort;
}): CognitoIdentityResolver {
  const provider = `cognito-idp.ap-south-1.amazonaws.com/${userPoolId}`;
  return {
    async resolve(idToken) {
      if (
        !isCognitoIdentityId(identityPoolId) ||
        !identityPoolId.startsWith('ap-south-1:') ||
        !/^ap-south-1_[A-Za-z0-9]+$/.test(userPoolId)
      ) {
        throw new Error('Cognito pools are not configured for ap-south-1');
      }
      try {
        const { IdentityId } = await client.send(
          new GetIdCommand({
            IdentityPoolId: identityPoolId,
            Logins: { [provider]: idToken },
          }),
        );
        if (!isCognitoIdentityId(IdentityId) || !IdentityId.startsWith('ap-south-1:')) {
          throw new Error('Cognito returned an invalid identity ID');
        }
        return IdentityId;
      } catch (error) {
        if (error instanceof Error && error.name === 'NotAuthorizedException') return null;
        throw error;
      }
    },
  };
}
