import { DomainHttpError } from './problem';

const COGNITO_IDENTITY_ID_REGEX =
  /^[a-z]{2}(?:-[a-z]+)+-\d+:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AttachRequest {
  readonly identityId: string;
}

function badRequest(detail: string, instance?: string): DomainHttpError {
  return new DomainHttpError({
    status: 400,
    detail,
    ...(instance !== undefined ? { instance } : {}),
  });
}

export function isCognitoIdentityId(value: unknown): value is string {
  return typeof value === 'string' && COGNITO_IDENTITY_ID_REGEX.test(value);
}

export function parseAttachRequestBody(
  rawText: string | undefined,
  instance?: string,
): AttachRequest {
  if (rawText === undefined || rawText.trim().length === 0) {
    throw badRequest('Request body must be a JSON object with identityId', instance);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw badRequest('Request body must be valid JSON', instance);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw badRequest('Request body must be a JSON object', instance);
  }
  const keys = Object.keys(parsed);
  if (keys.some((key) => key !== 'identityId')) {
    throw badRequest('Request body contains unsupported fields', instance);
  }
  const identityId: unknown = Reflect.get(parsed, 'identityId');
  if (!isCognitoIdentityId(identityId)) {
    throw badRequest('identityId must be a valid Cognito identity ID (<region>:<uuid>)', instance);
  }
  return { identityId };
}
