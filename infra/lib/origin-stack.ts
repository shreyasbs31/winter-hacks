import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { Runtime, Function as LambdaFunction, Code } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { config, type StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';
import {
  HASHED_ASSET_CACHE_CONTROL,
  SHELL_CACHE_CONTROL,
  TILE_CACHE_CONTROL,
  cacheControlForKey,
} from './edge-cache';
import { apiHostname, edgeRemovalPolicy } from './edge-stack';

/**
 * Lambda synchronous responses are capped at 6 MB. HTTP API payload is 10 MB.
 * Base64 JSON leaves about 4.5 MB of object bytes; larger objects return 502.
 */
export const ORIGIN_MAX_OBJECT_BYTES = 4_500_000;

/** Lambda sync invoke response limit. Used when checking the encoded proxy body. */
export const ORIGIN_LAMBDA_RESPONSE_BYTES = 6 * 1024 * 1024;

export interface OriginStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

/** Distinct from Edge so both stacks can exist on one stage. */
export function originNames(stage: string): {
  readonly tiles: string;
  readonly web: string;
  readonly api: string;
  readonly handler: string;
  readonly builder: string;
} {
  return {
    tiles: `kohra-origin-tiles-${stage}`,
    web: `kohra-origin-web-${stage}`,
    api: `kohra-origin-${stage}`,
    handler: `kohra-origin-${stage}`,
    builder: `kohra-origin-tiles-build-${stage}`,
  };
}

export function originRemovalPolicy(stage: string): RemovalPolicy {
  return edgeRemovalPolicy(stage);
}

function isFile(uri: string): boolean {
  const name = uri.substring(uri.lastIndexOf('/') + 1);
  return name.indexOf('.') !== -1;
}

/**
 * Same rewrite as the CloudFront SPA function: extension-less app paths
 * become index.html; `/api` and `/tiles` are left alone so a miss stays 404.
 */
export function originRewritePath(uri: string): string {
  const path = (uri.split('?')[0] ?? '/').replace(/\/{2,}/g, '/');
  if (path === '/api' || path.startsWith('/api/')) return path;
  if (path === '/tiles' || path.startsWith('/tiles/')) return path;
  if (path === '/console' || path.startsWith('/console/')) {
    return isFile(path) ? path : '/console/index.html';
  }
  return isFile(path) ? path : '/index.html';
}

export function originBucketForPath(uri: string): 'tiles' | 'web' {
  const path = originRewritePath(uri);
  return path === '/tiles' || path.startsWith('/tiles/') ? 'tiles' : 'web';
}

export function originObjectKey(uri: string): string {
  return originRewritePath(uri).replace(/^\/+/, '');
}

export function contentTypeForKey(key: string): string {
  const name = key.slice(key.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot === -1 ? '' : name.slice(dot);
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.ico':
      return 'image/x-icon';
    case '.woff2':
      return 'font/woff2';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.mp4':
      return 'video/mp4';
    case '.webmanifest':
      return 'application/manifest+json';
    case '.map':
      return 'application/json';
    case '.txt':
      return 'text/plain; charset=utf-8';
    case '.wasm':
      return 'application/wasm';
    default:
      return 'application/octet-stream';
  }
}

export function originPayloadTooLarge(byteLength: number): boolean {
  return byteLength > ORIGIN_MAX_OBJECT_BYTES;
}

/** Cache-Control for the rewritten object key, from the same function Edge uses. */
export function originCacheControl(uri: string): string {
  return cacheControlForKey(originObjectKey(uri));
}

function privateBucket(
  scope: Construct,
  id: string,
  bucketName: string,
  removal: RemovalPolicy,
): s3.Bucket {
  return new s3.Bucket(scope, id, {
    bucketName,
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    encryption: s3.BucketEncryption.S3_MANAGED,
    enforceSSL: true,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
    removalPolicy: removal,
    autoDeleteObjects: removal === RemovalPolicy.DESTROY,
  });
}

/**
 * CommonJS handler. Runtime provides @aws-sdk/client-s3 and @aws-sdk/client-lambda.
 * Oversized objects return 502; the body is never truncated.
 */
export const ORIGIN_HANDLER_CODE = `'use strict';
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const zlib = require('zlib');

const s3 = new S3Client({});
const lambda = new LambdaClient({});
const TILES = process.env.TILES_BUCKET;
const WEB = process.env.WEB_BUCKET;
const TILE_BUILDER = process.env.TILE_BUILDER_FUNCTION || '';
const VIS = process.env.VISIBILITY_API_DOMAIN || '';
const INC = process.env.INCIDENT_API_DOMAIN || '';
const MAX = Number(process.env.MAX_OBJECT_BYTES || '${ORIGIN_MAX_OBJECT_BYTES}');
const LAMBDA_MAX = Number(process.env.LAMBDA_RESPONSE_BYTES || '${ORIGIN_LAMBDA_RESPONSE_BYTES}');
const TILE_CC = ${JSON.stringify(TILE_CACHE_CONTROL)};
const SHELL_CC = ${JSON.stringify(SHELL_CACHE_CONTROL)};
const HASH_CC = ${JSON.stringify(HASHED_ASSET_CACHE_CONTROL)};
const VIS_MAX_AGE = ${JSON.stringify(String(config.vis.cacheCfMin * 60))};

const HOP = {
  connection: 1, 'keep-alive': 1, 'proxy-authenticate': 1, 'proxy-authorization': 1,
  te: 1, trailer: 1, 'transfer-encoding': 1, upgrade: 1, host: 1, 'content-length': 1,
};

function json(status, body, extra) {
  return {
    statusCode: status,
    headers: Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store' }, extra || {}),
    body: JSON.stringify(body),
  };
}

function tooLarge(bytes) {
  return json(502, {
    error: 'object exceeds Lambda and API Gateway payload limits',
    limitBytes: MAX,
    bytes: bytes,
  });
}

function isFile(uri) {
  var name = uri.substring(uri.lastIndexOf('/') + 1);
  return name.indexOf('.') !== -1;
}

function rewrite(uri) {
  var path = String(uri || '/').split('?')[0];
  if (path === '/api' || path.indexOf('/api/') === 0) return path;
  if (path === '/tiles' || path.indexOf('/tiles/') === 0) return path;
  if (path === '/console' || path.indexOf('/console/') === 0) {
    return isFile(path) ? path : '/console/index.html';
  }
  return isFile(path) ? path : '/index.html';
}

function cacheControlForKey(key) {
  var normalised = String(key || '').replace(/^\\/+/, '');
  if (normalised.indexOf('tiles/') === 0) return TILE_CC;
  var name = normalised.slice(normalised.lastIndexOf('/') + 1);
  if (name === 'index.html' || name === 'sw.js' || (name.indexOf('workbox-') === 0 && name.slice(-3) === '.js')) {
    return SHELL_CC;
  }
  return HASH_CC;
}

function contentTypeForKey(key) {
  var name = key.slice(key.lastIndexOf('/') + 1).toLowerCase();
  var dot = name.lastIndexOf('.');
  var ext = dot === -1 ? '' : name.slice(dot);
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js' || ext === '.mjs') return 'text/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.json' || ext === '.map') return 'application/json';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.ico') return 'image/x-icon';
  if (ext === '.woff2') return 'font/woff2';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webmanifest') return 'application/manifest+json';
  if (ext === '.txt') return 'text/plain; charset=utf-8';
  if (ext === '.wasm') return 'application/wasm';
  return 'application/octet-stream';
}

function safeKey(key) {
  if (!key || key.indexOf('..') !== -1 || key.indexOf('\\\\') !== -1) return null;
  return key;
}

function apiHost(path) {
  if (VIS && (path === '/api/v1/time' || path.indexOf('/api/v1/visibility') === 0)) return VIS;
  if (INC && path.indexOf('/api/v1/') === 0) return INC;
  return '';
}

function missing(path) {
  return json(404, { error: 'not found', path: path });
}

function tileGh5(key) {
  var match = /^tiles\\/v1\\/([0-9bcdefghjkmnpqrstuvwxyz]{5})\\.json$/.exec(String(key || ''));
  return match ? match[1] : '';
}

async function maybeBuildTile(bucket, key, method, path, event, retried) {
  var query = String((event && event.rawQueryString) || '');
  if (query.indexOf('compile=0') !== -1) return missing(path);
  if (retried || bucket !== TILES || !TILE_BUILDER) return missing(path);
  var gh5 = tileGh5(key);
  if (!gh5) return missing(path);
  var invoked;
  try {
    invoked = await lambda.send(new InvokeCommand({
      FunctionName: TILE_BUILDER,
      Payload: Buffer.from(JSON.stringify({ gh5: gh5 })),
    }));
  } catch (err) {
    return json(502, { error: 'tile compile failed' });
  }
  if (invoked.FunctionError) return json(502, { error: 'tile compile failed' });
  var raw = invoked.Payload ? Buffer.from(invoked.Payload).toString('utf8') : '{}';
  var payload = {};
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    return json(502, { error: 'tile compile failed' });
  }
  if (payload.status === 404) return missing(path);
  if (payload.status !== 200) return json(502, { error: 'tile compile failed' });
  return serveObject(bucket, key, method, path, event, true);
}

async function readBody(stream) {
  if (!stream) return Buffer.alloc(0);
  if (typeof stream.transformToByteArray === 'function') {
    return Buffer.from(await stream.transformToByteArray());
  }
  var chunks = [];
  for await (var chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function isTextType(type) {
  return /^(text\\/|application\\/(json|javascript|manifest\\+json|xml|problem\\+json)|image\\/svg)/i.test(type || '');
}

function acceptEncoding(event) {
  var headers = (event && event.headers) || {};
  return String(headers['accept-encoding'] || headers['Accept-Encoding'] || '').toLowerCase();
}

function compressBody(bytes, type, alreadyEncoded, accept) {
  if (alreadyEncoded) return { bytes: bytes, encoding: alreadyEncoded };
  if (!isTextType(type)) return { bytes: bytes, encoding: '' };
  if (accept.indexOf('br') !== -1) {
    var brParams = {};
    brParams[zlib.constants.BROTLI_PARAM_QUALITY] = 5;
    var br = zlib.brotliCompressSync(bytes, { params: brParams });
    if (br.length < bytes.length) return { bytes: br, encoding: 'br' };
  }
  if (accept.indexOf('gzip') !== -1) {
    var gz = zlib.gzipSync(bytes, { level: 6 });
    if (gz.length < bytes.length) return { bytes: gz, encoding: 'gzip' };
  }
  return { bytes: bytes, encoding: '' };
}

async function serveObject(bucket, key, method, path, event, retried) {
  var safe = safeKey(key);
  if (!safe) return missing(path);
  var out;
  try {
    out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: safe }));
  } catch (err) {
    var status = err && err.$metadata && err.$metadata.httpStatusCode;
    var name = err && (err.name || err.Code);
    if (name === 'NoSuchKey' || name === 'NotFound' || status === 404 || name === 'AccessDenied' || status === 403) {
      return maybeBuildTile(bucket, key, method, path, event, retried);
    }
    return json(502, { error: 'origin read failed' });
  }
  var declared = typeof out.ContentLength === 'number' ? out.ContentLength : 0;
  if (declared > MAX) return tooLarge(declared);
  var bytes = await readBody(out.Body);
  if (bytes.length > MAX) return tooLarge(bytes.length);
  var declaredType = out.ContentType || '';
  var type = declaredType && declaredType !== 'binary/octet-stream' && declaredType !== 'application/octet-stream'
    ? declaredType
    : contentTypeForKey(safe);
  var packed = compressBody(bytes, type, out.ContentEncoding || '', acceptEncoding(event));
  var headers = {
    'content-type': type,
    'cache-control': cacheControlForKey(safe),
    vary: 'Accept-Encoding',
  };
  if (packed.encoding) headers['content-encoding'] = packed.encoding;
  if (method === 'HEAD') return { statusCode: 200, headers: headers, body: '' };
  var text = isTextType(type) && !packed.encoding;
  var body = text ? packed.bytes.toString('utf8') : packed.bytes.toString('base64');
  var encoded = text ? Buffer.byteLength(body) : body.length;
  if (encoded > LAMBDA_MAX) return tooLarge(packed.bytes.length);
  return {
    statusCode: 200,
    headers: headers,
    body: body,
    isBase64Encoded: !text,
  };
}

function forwardHeaders(incoming) {
  var out = {};
  var src = incoming || {};
  Object.keys(src).forEach(function (key) {
    if (!HOP[key.toLowerCase()]) out[key] = src[key];
  });
  return out;
}

async function proxy(host, event, path) {
  var query = event.rawQueryString ? '?' + event.rawQueryString : '';
  var method = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || 'GET';
  var headers = forwardHeaders(event.headers);
  var init = { method: method, headers: headers, redirect: 'manual' };
  if (method !== 'GET' && method !== 'HEAD' && event.body) {
    init.body = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : event.body;
  }
  var upstream;
  try {
    upstream = await fetch('https://' + host + path + query, init);
  } catch (err) {
    return json(502, { error: 'api origin unreachable' });
  }
  var buf = Buffer.from(await upstream.arrayBuffer());
  if (buf.length > MAX) return tooLarge(buf.length);
  var outHeaders = {};
  upstream.headers.forEach(function (value, key) {
    if (!HOP[key.toLowerCase()]) outHeaders[key] = value;
  });
  delete outHeaders['content-encoding'];
  delete outHeaders['Content-Encoding'];
  if (upstream.status !== 200) {
    if (!outHeaders['cache-control']) outHeaders['cache-control'] = 'no-store';
  } else if (path.indexOf('/api/v1/visibility') === 0 && !outHeaders['cache-control']) {
    outHeaders['cache-control'] = 'max-age=' + VIS_MAX_AGE;
  }
  if (path === '/api/v1/time' && !outHeaders['cache-control']) {
    outHeaders['cache-control'] = 'no-store';
  }
  var type = outHeaders['content-type'] || '';
  var text = isTextType(type);
  var body = method === 'HEAD' ? '' : (text ? buf.toString('utf8') : buf.toString('base64'));
  return {
    statusCode: upstream.status,
    headers: outHeaders,
    body: body,
    isBase64Encoded: method !== 'HEAD' && !text,
  };
}

exports.handler = async function (event) {
  var path = (event && (event.rawPath || (event.requestContext && event.requestContext.http && event.requestContext.http.path))) || '/';
  var method = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || 'GET';
  if (path.indexOf('..') !== -1) return missing(path);
  var host = apiHost(path);
  if (host) return proxy(host, event, path);
  if (method !== 'GET' && method !== 'HEAD') return json(405, { error: 'method not allowed' });
  var rewritten = rewrite(path);
  var key = rewritten.replace(/^\\/+/, '');
  var bucket = rewritten.indexOf('/tiles/') === 0 || rewritten === '/tiles' ? TILES : WEB;
  return serveObject(bucket, key, method, path, event);
};
`;

function originHandlerDir(): string {
  const hash = createHash('sha256').update(ORIGIN_HANDLER_CODE).digest('hex').slice(0, 16);
  const dir = fileURLToPath(new URL(`../cdk.out/origin-handler/${hash}`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.js'), ORIGIN_HANDLER_CODE);
  return dir;
}

/**
 * Origin fallback when CloudFront cannot be used.
 * One Mumbai HTTP API serves Drive, console, tiles, and optional API proxies.
 * Construct id `Origin`; stack name `Kohra-<stage>-Origin`.
 * No CloudFront, no lookups, no dependency on Visibility or Incident.
 */
export class OriginStack extends Stack {
  constructor(scope: Construct, id: string, props: OriginStackProps) {
    const { stageConfig, ...stackProps } = props;
    super(scope, id, stackProps);
    const stage = stageConfig.stage;
    const names = originNames(stage);
    const removal = originRemovalPolicy(stage);
    const visibility =
      stageConfig.visibilityApiDomain === null ? '' : apiHostname(stageConfig.visibilityApiDomain);
    const incident =
      stageConfig.incidentApiDomain === null ? '' : apiHostname(stageConfig.incidentApiDomain);

    if (config.ops.logRetentionDays !== Number(logs.RetentionDays.TWO_WEEKS)) {
      throw new Error('ops.logRetentionDays does not match the Lambda log group');
    }

    const tiles = privateBucket(this, 'Tiles', names.tiles, removal);
    const web = privateBucket(this, 'Web', names.web, removal);

    const handlerLogs = new logs.LogGroup(this, 'HandlerLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const builderLogs = new logs.LogGroup(this, 'TileBuilderLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const builder = new NodejsFunction(this, 'TileBuilder', {
      functionName: names.builder,
      runtime: Runtime.NODEJS_22_X,
      entry: fileURLToPath(new URL('../../packages/tiles-builder/src/lambda.ts', import.meta.url)),
      handler: 'handler',
      projectRoot: fileURLToPath(new URL('../../', import.meta.url)),
      depsLockFilePath: fileURLToPath(new URL('../../pnpm-lock.yaml', import.meta.url)),
      timeout: Duration.seconds(28),
      memorySize: 1024,
      logGroup: builderLogs,
      environment: {
        TILES_BUCKET: tiles.bucketName,
      },
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node22',
        externalModules: ['@aws-sdk/*'],
        format: OutputFormat.CJS,
        commandHooks: {
          beforeBundling(): string[] {
            return [];
          },
          beforeInstall(): string[] {
            return [];
          },
          afterBundling(inputDir: string, outputDir: string): string[] {
            return [`cp "${inputDir}/data/stop-overrides.json" "${outputDir}/stop-overrides.json"`];
          },
        },
      },
    });
    builder.applyRemovalPolicy(removal);
    tiles.grantReadWrite(builder);

    const handler = new LambdaFunction(this, 'Handler', {
      functionName: names.handler,
      runtime: Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: Code.fromAsset(originHandlerDir()),
      timeout: Duration.seconds(29),
      memorySize: 512,
      logGroup: handlerLogs,
      environment: {
        TILES_BUCKET: tiles.bucketName,
        WEB_BUCKET: web.bucketName,
        TILE_BUILDER_FUNCTION: builder.functionName,
        VISIBILITY_API_DOMAIN: visibility,
        INCIDENT_API_DOMAIN: incident,
        MAX_OBJECT_BYTES: String(ORIGIN_MAX_OBJECT_BYTES),
        LAMBDA_RESPONSE_BYTES: String(ORIGIN_LAMBDA_RESPONSE_BYTES),
      },
    });
    handler.applyRemovalPolicy(removal);
    tiles.grantRead(handler);
    web.grantRead(handler);
    builder.grantInvoke(handler);

    const api = new HttpApi(this, 'Api', {
      apiName: names.api,
      defaultIntegration: new HttpLambdaIntegration('Origin', handler),
    });
    api.applyRemovalPolicy(removal);

    new CfnOutput(this, 'OriginDomain', {
      description: 'execute-api hostname only. The fallback origin is this host over TLS.',
      value: Fn.select(2, Fn.split('/', api.apiEndpoint)),
    });
  }
}
