import { DomainHttpError } from './problem';

export const RESPONDER_GROUPS = ['responders', 'admins'] as const;

export function parseCognitoGroups(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
  }
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const decoded: unknown = JSON.parse(trimmed);
      if (Array.isArray(decoded)) return parseCognitoGroups(decoded);
    } catch {
      // API Gateway can forward groups as an unquoted bracketed list.
    }
  }
  const unwrapped =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1).trim() : trimmed;
  if (unwrapped.length === 0) return [];
  return unwrapped
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function requireResponderGroup(
  claims: Readonly<Record<string, unknown>> | undefined,
  instance?: string,
): { readonly groups: readonly string[] } {
  if (!claims || Object.keys(claims).length === 0) {
    throw new DomainHttpError({
      status: 401,
      detail: 'Missing or invalid authentication token',
      ...(instance !== undefined ? { instance } : {}),
    });
  }
  const groups = parseCognitoGroups(claims['cognito:groups']);
  const allowed = groups.some((group) => group === 'responders' || group === 'admins');
  if (!allowed) {
    throw new DomainHttpError({
      status: 403,
      detail: 'Responder or admin group membership required',
      ...(instance !== undefined ? { instance } : {}),
    });
  }
  return { groups };
}
