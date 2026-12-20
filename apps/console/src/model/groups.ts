export const CONSOLE_GROUPS: readonly string[] = ['responders', 'admins'];
export type ConsoleGroup = 'responders' | 'admins';

export function parseCognitoGroups(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  const unwrapped =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1).trim() : trimmed;
  if (unwrapped.length === 0) return [];
  return unwrapped
    .split(/[\s,]+/)
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter((part) => part.length > 0);
}

export function isConsoleGroup(groups: readonly string[]): boolean {
  return groups.some((group) => group === 'responders' || group === 'admins');
}

export function isAdminGroup(groups: readonly string[]): boolean {
  return groups.includes('admins');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decode a JWT payload without verifying the signature (the API verifies). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  const payload = parts[1];
  if (!payload) return null;
  try {
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
    const json: unknown = JSON.parse(atob(padded + pad));
    return isRecord(json) ? json : null;
  } catch {
    return null;
  }
}

export function groupsFromIdToken(idToken: string): string[] {
  const payload = decodeJwtPayload(idToken);
  if (!payload) return [];
  return parseCognitoGroups(payload['cognito:groups']);
}
