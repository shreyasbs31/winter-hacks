import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { config, type StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';

/**
 * Viewer-request rewrite for the two app behaviours only.
 * A path whose last segment contains a dot is a file and is left alone.
 * `/api` is left alone so a missing API route 404s from the web bucket (Q6).
 * `/tiles/*` never uses this function.
 */
export const SPA_FUNCTION_CODE = `function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '/api' || uri.indexOf('/api/') === 0) return request;
  if (uri === '/console' || uri.indexOf('/console/') === 0) {
    if (!isFile(uri)) request.uri = '/console/index.html';
    return request;
  }
  if (!isFile(uri)) request.uri = '/index.html';
  return request;
}
function isFile(uri) {
  var name = uri.substring(uri.lastIndexOf('/') + 1);
  return name.indexOf('.') !== -1;
}
`;

export interface EdgeStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

/** Physical names. Every one carries the stage (TD 15.2). */
export function edgeNames(stage: string): {
  readonly tiles: string;
  readonly web: string;
  readonly oac: string;
  readonly spa: string;
  readonly visibilityCache: string;
} {
  return {
    tiles: `kohra-tiles-${stage}`,
    web: `kohra-web-${stage}`,
    oac: `kohra-oac-${stage}`,
    spa: `kohra-spa-${stage}`,
    visibilityCache: `kohra-visibility-${stage}`,
  };
}

/**
 * Demo keeps the buckets and the distribution if the stack is deleted.
 * Dev and sandboxes do not. Same split as the Cognito pools (Q46, Q52).
 */
export function edgeRemovalPolicy(stage: string): RemovalPolicy {
  return stage === 'demo' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}

/**
 * A stage-file API value is a hostname. A scheme or a path is rejected
 * so the behaviour is not added from a URL someone pasted by mistake.
 */
export function apiHostname(value: string): string {
  const hostname = value.trim();
  if (
    hostname.length === 0 ||
    hostname.includes('://') ||
    hostname.includes('/') ||
    hostname.includes('?') ||
    hostname.includes(':') ||
    /\s/.test(hostname)
  ) {
    throw new Error('API domain must be a hostname with no scheme and no path');
  }
  return hostname;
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
  });
}

/**
 * ListBucket makes a missing key 404. Without it, S3 answers 403 and the
 * missing-tile check would fail. The statement is this distribution only.
 * AccessLevel.LIST is not used: that path warns on every synth.
 */
function allowThisDistributionToList(bucket: s3.Bucket, distributionArn: string): void {
  bucket.addToResourcePolicy(
    new iam.PolicyStatement({
      sid: 'AllowThisDistributionToList',
      principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
      actions: ['s3:ListBucket'],
      resources: [bucket.bucketArn],
      conditions: { StringEquals: { 'AWS:SourceArn': distributionArn } },
    }),
  );
}

function staticBehavior(
  origin: cloudfront.IOrigin,
  spa: cloudfront.IFunction | undefined,
): cloudfront.BehaviorOptions {
  return {
    origin,
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
    cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
    // One managed policy. Object Cache-Control is the TTL (edge-cache.ts, Q52).
    cachePolicy: cloudfront.CachePolicy.USE_ORIGIN_CACHE_CONTROL_HEADERS,
    compress: true,
    functionAssociations:
      spa === undefined
        ? undefined
        : [{ function: spa, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
  };
}

function apiBehavior(
  origin: cloudfront.IOrigin,
  allowed: cloudfront.AllowedMethods,
  cachePolicy: cloudfront.ICachePolicy,
): cloudfront.BehaviorOptions {
  return {
    origin,
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
    allowedMethods: allowed,
    cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
    cachePolicy,
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    compress: true,
  };
}

/**
 * TD 6: CloudFront caches a real visibility forecast for `config.vis.cacheCfMin` minutes.
 * Minimum TTL is 0 so fallback, stale and error responses that send `no-store` are not cached.
 * The cache key is the rounded lat/lon query strings the phone already sends.
 */
function visibilityCachePolicy(scope: Construct, stage: string): cloudfront.CachePolicy {
  const ttl = Duration.minutes(config.vis.cacheCfMin);
  return new cloudfront.CachePolicy(scope, 'VisibilityCache', {
    cachePolicyName: edgeNames(stage).visibilityCache,
    comment: 'Visibility cached on rounded lat and lon (TD 6)',
    minTtl: Duration.seconds(0),
    defaultTtl: ttl,
    maxTtl: ttl,
    cookieBehavior: cloudfront.CacheCookieBehavior.none(),
    headerBehavior: cloudfront.CacheHeaderBehavior.none(),
    queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList('lat', 'lon'),
    enableAcceptEncodingGzip: true,
    enableAcceptEncodingBrotli: true,
  });
}

/**
 * Edge (TD 15.1): private tiles and web buckets, one CloudFront distribution.
 * Construct id `Edge`; stack name `Kohra-<stage>-Edge`.
 * API behaviours are added only when the stage file has that hostname (Q6).
 * No lookups and no reference to a stack that is not in this app.
 */
export class EdgeStack extends Stack {
  constructor(scope: Construct, id: string, props: EdgeStackProps) {
    const { stageConfig, ...stackProps } = props;
    super(scope, id, stackProps);
    const stage = stageConfig.stage;
    const names = edgeNames(stage);
    const removal = edgeRemovalPolicy(stage);
    const visibility = stageConfig.visibilityApiDomain;
    const incident = stageConfig.incidentApiDomain;

    const tiles = privateBucket(this, 'Tiles', names.tiles, removal);
    const web = privateBucket(this, 'Web', names.web, removal);

    const oac = new cloudfront.S3OriginAccessControl(this, 'OriginAccess', {
      originAccessControlName: names.oac,
      description: `KOHRA ${stage} reads the tiles and web buckets`,
    });
    oac.applyRemovalPolicy(removal);

    const tilesOrigin = origins.S3BucketOrigin.withOriginAccessControl(tiles, {
      originAccessControl: oac,
    });
    const webOrigin = origins.S3BucketOrigin.withOriginAccessControl(web, {
      originAccessControl: oac,
    });

    const spa = new cloudfront.Function(this, 'Spa', {
      functionName: names.spa,
      comment: 'Extension-less app paths fall back to index.html. Tiles do not use this.',
      code: cloudfront.FunctionCode.fromInline(SPA_FUNCTION_CODE),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    });
    spa.applyRemovalPolicy(removal);

    const additional: Record<string, cloudfront.BehaviorOptions> = {};
    if (visibility !== null) {
      const origin = new origins.HttpOrigin(apiHostname(visibility), {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      });
      const read = cloudfront.AllowedMethods.ALLOW_GET_HEAD;
      const visCache = visibilityCachePolicy(this, stage);
      visCache.applyRemovalPolicy(removal);
      additional['/api/v1/visibility*'] = apiBehavior(origin, read, visCache);
      additional['/api/v1/time'] = apiBehavior(
        origin,
        read,
        cloudfront.CachePolicy.CACHING_DISABLED,
      );
    }
    if (incident !== null) {
      const origin = new origins.HttpOrigin(apiHostname(incident), {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      });
      additional['/api/v1/*'] = apiBehavior(
        origin,
        cloudfront.AllowedMethods.ALLOW_ALL,
        cloudfront.CachePolicy.CACHING_DISABLED,
      );
    }
    additional['/tiles/*'] = staticBehavior(tilesOrigin, undefined);
    additional['/console/*'] = staticBehavior(webOrigin, spa);

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      // Default *.cloudfront.net certificate. A viewer TLS policy needs a custom domain (Q18).
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      enableIpv6: true,
      defaultBehavior: staticBehavior(webOrigin, spa),
      additionalBehaviors: additional,
    });
    distribution.applyRemovalPolicy(removal);

    allowThisDistributionToList(tiles, distribution.distributionArn);
    allowThisDistributionToList(web, distribution.distributionArn);

    new CfnOutput(this, 'DistributionDomain', {
      description: 'CloudFront hostname only. https:// plus this host, no path, is the web origin.',
      value: distribution.distributionDomainName,
    });
    new CfnOutput(this, 'TilesBucket', { value: tiles.bucketName });
    new CfnOutput(this, 'WebBucket', { value: web.bucketName });
  }
}
