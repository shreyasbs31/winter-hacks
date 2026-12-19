import { Sha256 } from '@aws-crypto/sha256-js';
import { SignatureV4 } from '@smithy/signature-v4';

/** SigV4 service name of the AWS IoT data plane for MQTT over WebSocket (TD 12.4). */
export const IOT_SIGNING_SERVICE = 'iotdevicegateway';

export interface PresignIotUrlInput {
  /** ATS endpoint host, no scheme and no path. */
  host: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  /** Credential expiry, ms since the epoch. The URL expires with the credentials. */
  expiration: number;
  now: () => number;
}

/**
 * `wss://<host>/mqtt` presigned with SigV4 (TD 12.4): service `iotdevicegateway`, only `host`
 * signed, access key and secret only. AWS IoT rejects a URL whose signature covers the session
 * token, so `X-Amz-Security-Token` is appended after the signature.
 */
export async function presignIotUrl(input: PresignIotUrlInput): Promise<string> {
  const signedAt = input.now();
  const signer = new SignatureV4({
    service: IOT_SIGNING_SERVICE,
    region: input.region,
    credentials: { accessKeyId: input.accessKeyId, secretAccessKey: input.secretAccessKey },
    sha256: Sha256,
  });
  const signed = await signer.presign(
    {
      method: 'GET',
      protocol: 'wss:',
      hostname: input.host,
      path: '/mqtt',
      query: {},
      headers: { host: input.host },
    },
    {
      signingDate: new Date(signedAt),
      expiresIn: Math.max(1, Math.floor((input.expiration - signedAt) / 1000)),
    },
  );
  const params = Object.entries(signed.query ?? {}).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${key}=${encodeURIComponent(value)}`] : [],
  );
  params.push(`X-Amz-Security-Token=${encodeURIComponent(input.sessionToken)}`);
  return `wss://${input.host}/mqtt?${params.join('&')}`;
}
