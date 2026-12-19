import { StageName, type StageConfig } from '@kohra/core/contracts';

export const RESPONDER_GROUPS = ['responders', 'admins'] as const;
export type ResponderGroup = (typeof RESPONDER_GROUPS)[number];

export interface ResponderDirectory {
  createUser(userPoolId: string, email: string): Promise<void>;
  addToGroup(userPoolId: string, email: string, group: ResponderGroup): Promise<void>;
}

export interface CreateResponderArgs {
  readonly stage: StageName;
  readonly email: string;
  readonly group: ResponderGroup;
}

function parseEmail(value: string): string {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new Error(`email must be an email address, got "${value}"`);
  }
  return value;
}

export function parseGroup(value: string): ResponderGroup {
  if (value === 'responders' || value === 'admins') return value;
  throw new Error('group must be responders or admins');
}

export function parseCreateArgs(args: readonly string[]): CreateResponderArgs {
  const stage = args[0];
  const email = args[1];
  const group = args[2];
  const extra = args[3];
  if (stage === undefined || email === undefined || group === undefined || extra !== undefined) {
    throw new Error(
      'usage: pnpm --filter @kohra/create-responder run create -- <stage> <email> <group>',
    );
  }
  const parsedStage = StageName.safeParse(stage);
  if (!parsedStage.success) {
    throw new Error(`stage must be dev, demo, local, or sbx-<name>, got "${stage}"`);
  }
  return { stage: parsedStage.data, email: parseEmail(email), group: parseGroup(group) };
}

/**
 * AdminCreateUser plus the group (TD 6, TD 15.4). Cognito generates the temporary
 * password and emails it. This function never sees a password.
 */
export async function createResponder(input: {
  config: StageConfig;
  email: string;
  group: string;
  admin: ResponderDirectory;
}): Promise<void> {
  const email = parseEmail(input.email);
  const group = parseGroup(input.group);
  const userPoolId = input.config.userPoolId;
  if (userPoolId === null) {
    throw new Error(
      `stages/${input.config.stage}.json userPoolId is null. Deploy the Identity stack and paste the user pool id first.`,
    );
  }
  await input.admin.createUser(userPoolId, email);
  await input.admin.addToGroup(userPoolId, email, group);
}
