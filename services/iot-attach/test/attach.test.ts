import type { AttachPolicyCommand } from '@aws-sdk/client-iot';
import type { APIGatewayEventRequestContextV2 } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { createCognitoIdentityResolver } from '../src/adapters/cognito-identity';
import { createIotPolicyAttacher } from '../src/adapters/iot-policy-attacher';
import { createIotAttachHandler, type IotAttachEvent } from '../src/handlers/attach';

const userPoolId = 'ap-south-1_Example';
const identityPoolId = 'ap-south-1:87654321-1234-1234-1234-1234567890ab';
const validIdentityId = 'ap-south-1:12345678-1234-1234-1234-1234567890ab';
const tokenClaims = {
  iss: `https://cognito-idp.ap-south-1.amazonaws.com/${userPoolId}`,
  aud: 'console-client',
  token_use: 'id',
};
const matchingIdentity = { resolve: () => Promise.resolve(validIdentityId) };

function fixtureToken(claims: Record<string, unknown>): string {
  return `test-header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`;
}

function makeAttachEvent(args: {
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
  readonly claims?: Record<string, string | number | boolean | string[]> | null;
  readonly authorization?: string | null;
}): IotAttachEvent {
  const baseContext: APIGatewayEventRequestContextV2 = {
    accountId: '000000000000',
    apiId: 'api123',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: {
      method: 'POST',
      path: '/api/v1/iot/attach',
      protocol: 'HTTP/1.1',
      sourceIp: '127.0.0.1',
      userAgent: 'vitest',
    },
    requestId: 'req-attach-1',
    routeKey: 'POST /api/v1/iot/attach',
    stage: '$default',
    time: '18/Dec/2026:10:00:00 +0000',
    timeEpoch: 1766052000000,
  };

  const claims = {
    ...tokenClaims,
    ...(args.claims ?? { sub: 'resp-1', 'cognito:groups': ['responders'] }),
  };
  const authorization =
    args.authorization === null
      ? undefined
      : (args.authorization ?? `Bearer ${fixtureToken(claims)}`);
  const base = {
    version: '2.0',
    routeKey: 'POST /api/v1/iot/attach',
    rawPath: '/api/v1/iot/attach',
    rawQueryString: '',
    headers: authorization ? { authorization } : {},
    ...(args.body !== undefined ? { body: args.body } : {}),
    isBase64Encoded: args.isBase64Encoded ?? false,
  };

  if (args.claims === null) {
    return { ...base, requestContext: baseContext };
  }

  return {
    ...base,
    requestContext: {
      ...baseContext,
      authorizer: {
        principalId: null,
        integrationLatency: null,
        jwt: {
          claims,
          scopes: null,
        },
      },
    },
  };
}

describe('iot-attach service', () => {
  it('FR-CON-01 rejects unauthenticated requests with 401 and non-responder groups with 403 RFC 7807', async () => {
    const sent: AttachPolicyCommand[] = [];
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: matchingIdentity,
      attacher: createIotPolicyAttacher({
        client: {
          send(cmd) {
            sent.push(cmd);
            return Promise.resolve({});
          },
        },
      }),
    });

    const unauth = await handle(
      makeAttachEvent({
        body: JSON.stringify({ identityId: validIdentityId }),
        claims: null,
      }),
    );
    expect(unauth.statusCode).toBe(401);
    expect(unauth.headers?.['content-type']).toBe('application/problem+json');

    const driver = await handle(
      makeAttachEvent({
        body: JSON.stringify({ identityId: validIdentityId }),
        claims: { sub: 'drv-1', 'cognito:groups': ['drivers'] },
      }),
    );
    expect(driver.statusCode).toBe(403);
    expect(driver.headers?.['content-type']).toBe('application/problem+json');
    expect(sent).toHaveLength(0);
  });

  it('FR-CON-01 rejects malformed JSON, extra properties, and invalid Cognito identity IDs with 400 RFC 7807', async () => {
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: matchingIdentity,
      attacher: createIotPolicyAttacher({
        client: {
          send() {
            return Promise.resolve({});
          },
        },
      }),
    });

    const badInputs = [
      undefined,
      'not-json',
      JSON.stringify({}),
      JSON.stringify({ identityId: '12345678-1234-1234-1234-1234567890ab' }),
      JSON.stringify({ identityId: validIdentityId, extra: true }),
    ];

    for (const body of badInputs) {
      const res = await handle(makeAttachEvent({ body }));
      expect(res.statusCode).toBe(400);
      expect(res.headers?.['content-type']).toBe('application/problem+json');
      expect(JSON.parse(res.body ?? '{}')).toMatchObject({ status: 400, title: 'Bad Request' });
    }
  });

  it('NFR-07 attaches console policy idempotently and returns 204 for responders and admins', async () => {
    const commands: AttachPolicyCommand[] = [];
    let callCount = 0;
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      adminPolicyName: 'kohra-admin-dev',
      identities: matchingIdentity,
      attacher: createIotPolicyAttacher({
        client: {
          send(cmd) {
            commands.push(cmd);
            callCount += 1;
            if (callCount === 2) {
              const err = new Error('already attached');
              err.name = 'ResourceAlreadyExistsException';
              return Promise.reject(err);
            }
            return Promise.resolve({});
          },
        },
      }),
    });

    const first = await handle(
      makeAttachEvent({
        body: JSON.stringify({ identityId: validIdentityId }),
        claims: { sub: 'resp-1', 'cognito:groups': '[responders]' },
      }),
    );
    expect(first.statusCode).toBe(204);
    expect(first.body).toBe('');

    const second = await handle(
      makeAttachEvent({
        body: Buffer.from(JSON.stringify({ identityId: validIdentityId }), 'utf8').toString(
          'base64',
        ),
        isBase64Encoded: true,
        claims: { sub: 'adm-1', 'cognito:groups': '["admins"]' },
      }),
    );
    expect(second.statusCode).toBe(204);

    expect(commands).toHaveLength(2);
    expect(commands[0]?.input).toEqual({
      policyName: 'kohra-console-dev',
      target: validIdentityId,
    });
    expect(commands[1]?.input).toEqual({
      policyName: 'kohra-admin-dev',
      target: validIdentityId,
    });
  });

  it('NFR-08 logs contain zero identity IDs, user IDs, or request payloads', async () => {
    const lines: string[] = [];
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: matchingIdentity,
      attacher: createIotPolicyAttacher({
        client: {
          send() {
            return Promise.resolve({});
          },
        },
      }),
      logger: {
        info(fields) {
          lines.push(JSON.stringify({ level: 'info', ...fields }));
        },
        error(fields) {
          lines.push(JSON.stringify({ level: 'error', ...fields }));
        },
      },
    });

    const event = makeAttachEvent({
      body: JSON.stringify({ identityId: validIdentityId }),
      claims: { sub: 'secret-responder-sub', 'cognito:groups': ['responders'] },
    });
    expect((await handle(event)).statusCode).toBe(204);

    const logText = lines.join('\n');
    expect(logText).not.toContain(validIdentityId);
    expect(logText).not.toContain('secret-responder-sub');
    expect(logText).not.toContain(event.headers['authorization']);
  });

  it('NFR-07 rejects a different identity even for an admin', async () => {
    const attachPolicy = vi.fn(() => Promise.resolve());
    const resolve = vi.fn(matchingIdentity.resolve);
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: { resolve },
      attacher: { attachPolicy },
    });

    const response = await handle(
      makeAttachEvent({
        body: JSON.stringify({ identityId: 'ap-south-1:12345678-1234-1234-1234-1234567890cd' }),
        claims: { sub: 'admin-1', 'cognito:groups': ['admins'] },
      }),
    );
    expect(response.statusCode).toBe(403);
    expect(response.headers?.['content-type']).toBe('application/problem+json');
    expect(resolve).toHaveBeenCalledOnce();
    expect(attachPolicy).not.toHaveBeenCalled();
  });

  it('NFR-07 requires the ID token to match the authorized principal', async () => {
    const attachPolicy = vi.fn(() => Promise.resolve());
    const resolve = vi.fn(matchingIdentity.resolve);
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: { resolve },
      attacher: { attachPolicy },
    });
    const body = JSON.stringify({ identityId: validIdentityId });
    const cases = [
      makeAttachEvent({ body, authorization: null }),
      makeAttachEvent({ body, authorization: 'Bearer malformed' }),
      makeAttachEvent({
        body,
        authorization: `Bearer ${fixtureToken({ ...tokenClaims, sub: 'a-different-user' })}`,
      }),
      makeAttachEvent({
        body,
        claims: { token_use: 'access', sub: 'resp-1', 'cognito:groups': ['responders'] },
      }),
    ];
    for (const event of cases) expect((await handle(event)).statusCode).toBe(401);
    expect(resolve).not.toHaveBeenCalled();
    expect(attachPolicy).not.toHaveBeenCalled();
  });

  it('NFR-07 resolves the identity in the configured pool before attaching the policy', async () => {
    const send = vi.fn(() => Promise.resolve({ IdentityId: validIdentityId }));
    const attachPolicy = vi.fn(() => Promise.resolve());
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: createCognitoIdentityResolver({ identityPoolId, userPoolId, client: { send } }),
      attacher: { attachPolicy },
    });
    const token = fixtureToken({ ...tokenClaims, sub: 'resp-1' });
    const event = makeAttachEvent({
      body: JSON.stringify({ identityId: validIdentityId }),
      authorization: `Bearer ${token}`,
    });

    expect((await handle(event)).statusCode).toBe(204);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          IdentityPoolId: identityPoolId,
          Logins: { [`cognito-idp.ap-south-1.amazonaws.com/${userPoolId}`]: token },
        },
      }),
    );
    expect(attachPolicy).toHaveBeenCalledWith({
      policyName: 'kohra-console-dev',
      target: validIdentityId,
    });
  });

  it('NFR-07 fails closed when Cognito rejects the ID token or the lookup fails', async () => {
    const denied = new Error('private token details');
    denied.name = 'NotAuthorizedException';
    const send = vi
      .fn()
      .mockRejectedValueOnce(denied)
      .mockRejectedValueOnce(new Error('lookup unavailable'))
      .mockResolvedValueOnce({});
    const attachPolicy = vi.fn(() => Promise.resolve());
    const handle = createIotAttachHandler({
      policyName: 'kohra-console-dev',
      identities: createCognitoIdentityResolver({ identityPoolId, userPoolId, client: { send } }),
      attacher: { attachPolicy },
    });
    const event = makeAttachEvent({ body: JSON.stringify({ identityId: validIdentityId }) });
    expect((await handle(event)).statusCode).toBe(401);
    expect((await handle(event)).statusCode).toBe(500);
    expect((await handle(event)).statusCode).toBe(500);
    expect(attachPolicy).not.toHaveBeenCalled();
  });
});
