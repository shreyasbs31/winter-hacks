import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import {
  createCognitoIdentityResolver,
  type CognitoIdentityResolver,
} from '../adapters/cognito-identity';
import { createIotPolicyAttacher, type IotPolicyAttacher } from '../adapters/iot-policy-attacher';
import { parseAttachRequestBody } from '../domain/attach';
import { requireResponderGroup } from '../domain/auth';
import { createProblemDetail, DomainHttpError, type ProblemDetail } from '../domain/problem';

export type IotAttachEvent = APIGatewayProxyEventV2 | APIGatewayProxyEventV2WithJWTAuthorizer;

export interface AttachLogger {
  info(fields: {
    readonly msg: string;
    readonly statusCode: number;
    readonly requestId?: string;
  }): void;
  error(fields: {
    readonly msg: string;
    readonly statusCode: number;
    readonly errorName: string;
    readonly requestId?: string;
  }): void;
}

export interface IotAttachHandlerDeps {
  readonly policyName: string;
  readonly adminPolicyName?: string;
  readonly attacher: IotPolicyAttacher;
  readonly identities: CognitoIdentityResolver;
  readonly logger?: AttachLogger;
}

function defaultLogger(): AttachLogger {
  return {
    info(fields) {
      console.info(JSON.stringify({ level: 'info', ...fields }));
    },
    error(fields) {
      console.error(JSON.stringify({ level: 'error', ...fields }));
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractJwtClaims(event: IotAttachEvent): Record<string, unknown> | undefined {
  if (!('authorizer' in event.requestContext)) return undefined;
  const authorizer: unknown = event.requestContext.authorizer;
  if (!isRecord(authorizer)) return undefined;
  const jwt = authorizer['jwt'];
  if (!isRecord(jwt)) return undefined;
  const claims = jwt['claims'];
  return isRecord(claims) ? claims : undefined;
}

function readIdToken(
  header: string | undefined,
  claims: Readonly<Record<string, unknown>>,
): string | null {
  const token = /^(?:Bearer[ \t]+)?([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(header ?? '')?.[1];
  if (!token || claims['token_use'] !== 'id') return null;
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    // Bind the token sent to Cognito to the principal authorized by API Gateway.
    const matchesCaller =
      isRecord(decoded) &&
      decoded['token_use'] === 'id' &&
      ['iss', 'aud', 'sub'].every(
        (key) =>
          typeof claims[key] === 'string' && claims[key] !== '' && decoded[key] === claims[key],
      );
    return matchesCaller ? token : null;
  } catch {
    return null;
  }
}

function decodeBody(event: IotAttachEvent): string | undefined {
  if (event.body === undefined) return undefined;
  return event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
}

function problemResponse(problem: ProblemDetail): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: problem.status,
    headers: { 'content-type': 'application/problem+json' },
    body: JSON.stringify(problem),
  };
}

function isInvalidIotRequest(err: unknown): boolean {
  return isRecord(err) && err['name'] === 'InvalidRequestException';
}

export function createIotAttachHandler(
  deps: IotAttachHandlerDeps,
): (
  event: IotAttachEvent,
  context?: Pick<Context, 'awsRequestId'>,
) => Promise<APIGatewayProxyStructuredResultV2> {
  const logger = deps.logger ?? defaultLogger();

  return async (event, context) => {
    const path = event.rawPath || event.requestContext.http.path;
    const requestId = context?.awsRequestId ?? event.requestContext.requestId;

    try {
      const claims = extractJwtClaims(event);
      const { groups } = requireResponderGroup(claims, path);
      if (deps.policyName.trim().length === 0) {
        throw new Error('CONSOLE_IOT_POLICY_NAME is not configured');
      }
      const admin = groups.includes('admins');
      const { identityId } = parseAttachRequestBody(decodeBody(event), path);
      const idToken = claims && readIdToken(event.headers['authorization'], claims);
      const callerIdentityId = idToken ? await deps.identities.resolve(idToken) : null;
      if (callerIdentityId === null) {
        throw new DomainHttpError({
          status: 401,
          detail: 'A valid Cognito ID token is required',
          instance: path,
        });
      }
      if (callerIdentityId !== identityId) {
        throw new DomainHttpError({
          status: 403,
          detail: 'Identity ID does not belong to the caller',
          instance: path,
        });
      }
      if (admin && (!deps.adminPolicyName || deps.adminPolicyName.trim().length === 0)) {
        throw new Error('ADMIN_IOT_POLICY_NAME is not configured');
      }
      const policyName =
        admin && deps.adminPolicyName && deps.adminPolicyName.trim().length > 0
          ? deps.adminPolicyName
          : deps.policyName;
      await deps.attacher.attachPolicy({
        policyName,
        target: callerIdentityId,
      });
      logger.info({ msg: 'iot.attach.ok', statusCode: 204, requestId });
      return { statusCode: 204, body: '' };
    } catch (err) {
      if (err instanceof DomainHttpError) {
        logger.info({ msg: 'iot.attach.rejected', statusCode: err.problem.status, requestId });
        return problemResponse(err.problem);
      }
      if (isInvalidIotRequest(err)) {
        logger.info({ msg: 'iot.attach.invalid_target', statusCode: 400, requestId });
        return problemResponse(
          createProblemDetail({
            status: 400,
            detail: 'Rejected Cognito identity target',
            instance: path,
          }),
        );
      }
      logger.error({
        msg: 'iot.attach.error',
        statusCode: 500,
        errorName: err instanceof Error ? err.name : 'UnknownError',
        requestId,
      });
      return problemResponse(
        createProblemDetail({
          status: 500,
          detail: 'Internal server error',
          instance: path,
        }),
      );
    }
  };
}

let cachedHandler:
  | ((
      event: IotAttachEvent,
      context?: Pick<Context, 'awsRequestId'>,
    ) => Promise<APIGatewayProxyStructuredResultV2>)
  | undefined;

export async function handler(
  event: IotAttachEvent,
  context?: Pick<Context, 'awsRequestId'>,
): Promise<APIGatewayProxyStructuredResultV2> {
  if (!cachedHandler) {
    const policyName =
      process.env['CONSOLE_IOT_POLICY_NAME'] ?? process.env['IOT_POLICY_NAME'] ?? '';
    const adminPolicyName = process.env['ADMIN_IOT_POLICY_NAME'] ?? '';
    cachedHandler = createIotAttachHandler({
      policyName,
      adminPolicyName,
      attacher: createIotPolicyAttacher(),
      identities: createCognitoIdentityResolver({
        identityPoolId: process.env['COGNITO_IDENTITY_POOL_ID'] ?? '',
        userPoolId: process.env['COGNITO_USER_POOL_ID'] ?? '',
      }),
    });
  }
  return cachedHandler(event, context);
}
