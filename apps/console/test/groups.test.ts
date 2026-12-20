import { describe, expect, it } from 'vitest';
import {
  groupsFromIdToken,
  isAdminGroup,
  isConsoleGroup,
  parseCognitoGroups,
} from '../src/model/groups';

function tokenWith(payload: Record<string, unknown>): string {
  const body = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `aaa.${body}.bbb`;
}

describe('console groups', () => {
  it('FR-CON-01 accepts responders and admins', () => {
    expect(isConsoleGroup(['responders'])).toBe(true);
    expect(isConsoleGroup(['admins'])).toBe(true);
    expect(isAdminGroup(['admins'])).toBe(true);
    expect(isAdminGroup(['responders'])).toBe(false);
  });

  it('FR-CON-01 driver identities cannot use the console', () => {
    expect(isConsoleGroup([])).toBe(false);
    expect(isConsoleGroup(['drivers'])).toBe(false);
    expect(parseCognitoGroups(undefined)).toEqual([]);
  });

  it('FR-CON-01 reads cognito:groups from the ID token', () => {
    const token = tokenWith({ 'cognito:groups': ['responders'] });
    expect(groupsFromIdToken(token)).toEqual(['responders']);
    const driver = tokenWith({ sub: 'phone' });
    expect(isConsoleGroup(groupsFromIdToken(driver))).toBe(false);
  });
});
