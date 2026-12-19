import type { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { adminCreateUserInput } from './cognito';
import {
  createResponder,
  parseCreateArgs,
  type ResponderDirectory,
  type ResponderGroup,
} from './create';

function stage(userPoolId: string | null): StageConfig {
  return {
    stage: 'dev',
    region: 'ap-south-1',
    identityPoolId: null,
    iotEndpoint: null,
    userPoolId,
    userPoolClientId: null,
    webOrigin: null,
    testAreas: true,
    simulation: true,
    visibilityApiDomain: null,
    incidentApiDomain: null,
  };
}

function directory(): { admin: ResponderDirectory; calls: string[] } {
  const calls: string[] = [];
  const admin: ResponderDirectory = {
    createUser(userPoolId, email) {
      calls.push(`create ${userPoolId} ${email}`);
      return Promise.resolve();
    },
    addToGroup(userPoolId, email, group) {
      calls.push(`group ${userPoolId} ${email} ${group}`);
      return Promise.resolve();
    },
  };
  return { admin, calls };
}

describe('create-responder', () => {
  it('FR-CON-01 an admin is created in the admins group', async () => {
    const { admin, calls } = directory();
    await createResponder({
      config: stage('ap-south-1_Example'),
      email: 'ada@example.com',
      group: 'admins',
      admin,
    });
    expect(calls).toEqual([
      'create ap-south-1_Example ada@example.com',
      'group ap-south-1_Example ada@example.com admins',
    ]);
  });

  it('FR-CON-01 a responder is created in the responders group', async () => {
    const { admin, calls } = directory();
    await createResponder({
      config: stage('ap-south-1_Example'),
      email: 'ada@example.com',
      group: 'responders',
      admin,
    });
    expect(calls[1]).toBe('group ap-south-1_Example ada@example.com responders');
  });

  it('FR-CON-01 a bad group is rejected before any Cognito call', async () => {
    const { admin, calls } = directory();
    expect(() => parseCreateArgs(['dev', 'ada@example.com', 'drivers'])).toThrow(
      /responders or admins/,
    );
    await expect(
      createResponder({
        config: stage('ap-south-1_Example'),
        email: 'ada@example.com',
        group: 'owners',
        admin,
      }),
    ).rejects.toThrow(/responders or admins/);
    expect(calls).toEqual([]);
  });

  it('FR-CON-01 refuses to run when the user pool id is null', async () => {
    const { admin, calls } = directory();
    await expect(
      createResponder({
        config: stage(null),
        email: 'ada@example.com',
        group: 'admins' satisfies ResponderGroup,
        admin,
      }),
    ).rejects.toThrow(/userPoolId is null/);
    expect(calls).toEqual([]);
  });

  it('FR-CON-01 the create-user request sets no password and asks Cognito to email one', () => {
    const input = adminCreateUserInput('ap-south-1_Example', 'ada@example.com');
    expect(input.TemporaryPassword).toBeUndefined();
    expect(input.MessageAction).toBeUndefined();
    expect(input.DesiredDeliveryMediums).toEqual(['EMAIL']);
    expect(input.Username).toBe('ada@example.com');
    expect(JSON.stringify(input)).not.toMatch(/password/i);
  });

  it('FR-CON-01 the command line rejects a bad stage and a short argument list', () => {
    expect(() => parseCreateArgs(['nope', 'ada@example.com', 'admins'])).toThrow(/stage must be/);
    expect(() => parseCreateArgs(['dev', 'not-an-email', 'admins'])).toThrow(/email/);
    expect(() => parseCreateArgs(['dev', 'ada@example.com'])).toThrow(/usage:/);
  });
});
