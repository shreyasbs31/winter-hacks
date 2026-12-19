import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  type AdminAddUserToGroupCommandInput,
  type AdminCreateUserCommandInput,
  type CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import type { ResponderDirectory, ResponderGroup } from './create';

/** No TemporaryPassword and no MessageAction: Cognito generates the password and emails it. */
export function adminCreateUserInput(
  userPoolId: string,
  email: string,
): AdminCreateUserCommandInput {
  return {
    UserPoolId: userPoolId,
    Username: email,
    UserAttributes: [
      { Name: 'email', Value: email },
      { Name: 'email_verified', Value: 'true' },
    ],
    DesiredDeliveryMediums: ['EMAIL'],
  };
}

export function adminAddToGroupInput(
  userPoolId: string,
  email: string,
  group: ResponderGroup,
): AdminAddUserToGroupCommandInput {
  return { UserPoolId: userPoolId, Username: email, GroupName: group };
}

export function cognitoResponderDirectory(
  client: CognitoIdentityProviderClient,
): ResponderDirectory {
  return {
    async createUser(userPoolId, email) {
      await client.send(new AdminCreateUserCommand(adminCreateUserInput(userPoolId, email)));
    },
    async addToGroup(userPoolId, email, group) {
      await client.send(
        new AdminAddUserToGroupCommand(adminAddToGroupInput(userPoolId, email, group)),
      );
    },
  };
}
