import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { loadStageConfig } from '@kohra/iot-client/node';
import { cognitoResponderDirectory } from './cognito';
import { createResponder, parseCreateArgs } from './create';

const args = process.argv.slice(2).filter((arg) => arg !== '--');

try {
  const parsed = parseCreateArgs(args);
  const config = loadStageConfig(parsed.stage);
  const client = new CognitoIdentityProviderClient({ region: config.region });
  await createResponder({
    config,
    email: parsed.email,
    group: parsed.group,
    admin: cognitoResponderDirectory(client),
  });
  console.log(
    `Created ${parsed.email} in ${parsed.group} on ${parsed.stage}. Cognito emailed a temporary password.`,
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : 'create-responder failed');
  process.exitCode = 1;
}
