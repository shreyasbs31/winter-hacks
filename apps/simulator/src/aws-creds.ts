import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import type { TemporaryCredentials } from '@kohra/iot-client';

/**
 * Assumes `kohra-simulator-<stage>` with the operator's default AWS credentials.
 * Used only by live mode on AWS stages. Never logs keys.
 */
export async function assumeSimulatorRole(opts: {
  readonly stage: string;
  readonly region: string;
}): Promise<TemporaryCredentials> {
  const sts = new STSClient({ region: opts.region });
  const identity = await sts.send(new GetCallerIdentityCommand({}));
  const account = identity.Account;
  if (!account) throw new Error('live mode: could not read the AWS account id');
  const roleArn = `arn:aws:iam::${account}:role/kohra-simulator-${opts.stage}`;
  const assumed = await sts.send(
    new AssumeRoleCommand({
      RoleArn: roleArn,
      RoleSessionName: 'kohra-sim',
      DurationSeconds: 3600,
    }),
  );
  const creds = assumed.Credentials;
  if (!creds?.AccessKeyId || !creds.SecretAccessKey || !creds.SessionToken || !creds.Expiration) {
    throw new Error(`live mode: could not assume ${roleArn}`);
  }
  return {
    accessKeyId: creds.AccessKeyId,
    secretAccessKey: creds.SecretAccessKey,
    sessionToken: creds.SessionToken,
    expiration: creds.Expiration.getTime(),
  };
}
