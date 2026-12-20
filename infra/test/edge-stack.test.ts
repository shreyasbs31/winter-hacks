import { runInNewContext } from 'node:vm';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { config, type StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  HASHED_ASSET_CACHE_CONTROL,
  SHELL_CACHE_CONTROL,
  TILE_CACHE_CONTROL,
  cacheControlForKey,
} from '../lib/edge-cache';
import { SPA_FUNCTION_CODE, EdgeStack, edgeNames, edgeRemovalPolicy } from '../lib/edge-stack';
import { loadStage } from '../lib/stage';

const CACHING_DISABLED = '4135ea2d-6df8-44a3-9df3-4b5a84be39ad';
const VISIBILITY_TTL_S = config.vis.cacheCfMin * 60;

const devStage = loadStage('dev');
const noApiStage: StageConfig = {
  ...devStage,
  visibilityApiDomain: null,
  incidentApiDomain: null,
};
const { stack: devStack, template: devEdge } = edgeSynth(devStage);
const { template: noApiEdge } = edgeSynth(noApiStage);

describe('Edge stack', () => {
  it('FR-WEB-01 dev serves tiles and the apps from one PriceClass_200 distribution', () => {
    expect(devStack.stackName).toBe('Kohra-dev-Edge');
    expect(devStack.dependencies).toEqual([]);
    expect(devStack.region).toBe('ap-south-1');

    const names = edgeNames('dev');
    devEdge.resourceCountIs('AWS::S3::Bucket', 2);
    devEdge.resourceCountIs('AWS::CloudFront::Distribution', 1);
    devEdge.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    devEdge.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
    devEdge.resourceCountIs('AWS::CloudFront::Function', 1);
    devEdge.resourceCountIs('AWS::CloudFront::CachePolicy', 1);
    devEdge.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 0);
    devEdge.resourceCountIs('AWS::Lambda::Function', 0);
    devEdge.resourceCountIs('AWS::IAM::Role', 0);

    for (const bucketName of [names.tiles, names.web]) {
      devEdge.hasResource('AWS::S3::Bucket', {
        DeletionPolicy: 'Delete',
        UpdateReplacePolicy: 'Delete',
        Properties: {
          BucketName: bucketName,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            BlockPublicPolicy: true,
            IgnorePublicAcls: true,
            RestrictPublicBuckets: true,
          },
          OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
        },
      });
    }

    const dist = distributionConfig(devEdge);
    expect(dist.PriceClass).toBe('PriceClass_200');
    expect(dist.Aliases).toBeUndefined();
    expect(dist.ViewerCertificate).toBeUndefined();
    expect(JSON.stringify(dist)).not.toContain('TLSv1.2_2021');
    expect(JSON.stringify(dist)).not.toContain('AcmCertificate');
    expect(JSON.stringify(devEdge.toJSON())).not.toContain('WebsiteConfiguration');
    devEdge.hasOutput('TilesBucket', {});
    devEdge.hasOutput('WebBucket', {});
    devEdge.hasOutput('DistributionDomain', {});
  });

  it('FR-WEB-01 tiles have no function and a stage with no API hostnames has no API behaviour', () => {
    expect(devStage.visibilityApiDomain).not.toBeNull();
    expect(devStage.incidentApiDomain).not.toBeNull();

    const dist = distributionConfig(noApiEdge);
    const extra = cacheBehaviors(dist);
    const paths = extra.map(pathOf);
    expect(paths).toEqual(['/tiles/*', '/console/*']);
    expect(JSON.stringify(dist)).not.toContain('/api/v1');
    expect(customOriginDomains(dist)).toEqual([]);

    const tiles = extra.find((behavior) => pathOf(behavior) === '/tiles/*');
    const consoleBehaviour = extra.find((behavior) => pathOf(behavior) === '/console/*');
    const fallback = record(dist.DefaultCacheBehavior);
    expect(functionEvents(tiles)).toEqual([]);
    expect(functionEvents(consoleBehaviour)).toEqual(['viewer-request']);
    expect(functionEvents(fallback)).toEqual(['viewer-request']);
    expect(tiles?.LambdaFunctionAssociations).toBeUndefined();
    expect(consoleBehaviour?.LambdaFunctionAssociations).toBeUndefined();
    expect(fallback?.LambdaFunctionAssociations).toBeUndefined();
    expect(tiles?.TargetOriginId).not.toBe(fallback?.TargetOriginId);
    expect(consoleBehaviour?.TargetOriginId).toBe(fallback?.TargetOriginId);
    expect(tiles?.ViewerProtocolPolicy).toBe('redirect-to-https');
    expect(fallback?.ViewerProtocolPolicy).toBe('redirect-to-https');

    const code = functionCode(noApiEdge);
    expect(code).toBe(SPA_FUNCTION_CODE);
    expect(code).not.toContain('tiles');
    expect(JSON.stringify(noApiEdge.findResources('AWS::CloudFront::Function'))).toContain(
      'cloudfront-js-2.0',
    );
  });

  it('FR-WEB-01 filled dev stage hostnames add Visibility and Incident API behaviours', () => {
    const dist = distributionConfig(devEdge);
    const paths = cacheBehaviors(dist).map(pathOf);
    expect(paths).toContain('/api/v1/visibility*');
    expect(paths).toContain('/api/v1/time');
    expect(paths).toContain('/api/v1/*');
    expect(customOriginDomains(dist).sort()).toEqual(
      [devStage.incidentApiDomain, devStage.visibilityApiDomain].sort(),
    );
  });

  it('FR-WEB-01 a visibility hostname adds its two paths and no incident origin', () => {
    const { template } = edgeSynth({
      ...devStage,
      visibilityApiDomain: 'visibility.example.com',
      incidentApiDomain: null,
    });
    const dist = distributionConfig(template);
    const paths = cacheBehaviors(dist).map(pathOf);
    expect(paths.indexOf('/api/v1/visibility*')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/api/v1/time')).toBeGreaterThanOrEqual(0);
    expect(paths).not.toContain('/api/v1/*');
    expect(customOriginDomains(dist)).toEqual(['visibility.example.com']);
    expect(JSON.stringify(dist)).not.toContain('incident.example.com');

    const visibility = cacheBehaviors(dist).find(
      (behavior) => pathOf(behavior) === '/api/v1/visibility*',
    );
    const time = cacheBehaviors(dist).find((behavior) => pathOf(behavior) === '/api/v1/time');
    expect(visibility?.TargetOriginId).toBe(time?.TargetOriginId);
    expect(functionEvents(visibility)).toEqual([]);
    expect(functionEvents(time)).toEqual([]);
    expect(time?.CachePolicyId).toBe(CACHING_DISABLED);

    template.resourceCountIs('AWS::CloudFront::CachePolicy', 1);
    template.hasResourceProperties('AWS::CloudFront::CachePolicy', {
      CachePolicyConfig: {
        Name: edgeNames('dev').visibilityCache,
        MinTTL: 0,
        DefaultTTL: VISIBILITY_TTL_S,
        MaxTTL: VISIBILITY_TTL_S,
        ParametersInCacheKeyAndForwardedToOrigin: {
          CookiesConfig: { CookieBehavior: 'none' },
          HeadersConfig: { HeaderBehavior: 'none' },
          QueryStringsConfig: {
            QueryStringBehavior: 'whitelist',
            QueryStrings: ['lat', 'lon'],
          },
        },
      },
    });
    expect(visibility?.CachePolicyId).not.toBe(CACHING_DISABLED);
    expect(visibility?.CachePolicyId).not.toBe(time?.CachePolicyId);
  });

  it('FR-WEB-01 an incident hostname adds the catch-all and no visibility origin', () => {
    const { template } = edgeSynth({
      ...devStage,
      visibilityApiDomain: null,
      incidentApiDomain: 'incident.example.com',
    });
    const dist = distributionConfig(template);
    const paths = cacheBehaviors(dist).map(pathOf);
    expect(paths).toContain('/api/v1/*');
    expect(paths).not.toContain('/api/v1/visibility*');
    expect(paths).not.toContain('/api/v1/time');
    expect(customOriginDomains(dist)).toEqual(['incident.example.com']);
    const incident = cacheBehaviors(dist).find((behavior) => pathOf(behavior) === '/api/v1/*');
    expect(functionEvents(incident)).toEqual([]);
    expect(JSON.stringify(incident?.AllowedMethods)).toContain('POST');
    expect(incident?.CachePolicyId).toBe(CACHING_DISABLED);
    template.resourceCountIs('AWS::CloudFront::CachePolicy', 0);
  });

  it('FR-WEB-01 visibility paths are listed before the incident catch-all', () => {
    const dist = distributionConfig(
      edgeSynth({
        ...devStage,
        visibilityApiDomain: 'visibility.example.com',
        incidentApiDomain: 'incident.example.com',
      }).template,
    );
    const paths = cacheBehaviors(dist).map(pathOf);
    const catchAll = paths.indexOf('/api/v1/*');
    expect(paths.indexOf('/api/v1/visibility*')).toBeLessThan(catchAll);
    expect(paths.indexOf('/api/v1/time')).toBeLessThan(catchAll);
    expect(customOriginDomains(dist).sort()).toEqual([
      'incident.example.com',
      'visibility.example.com',
    ]);
    const visibility = cacheBehaviors(dist).find(
      (behavior) => pathOf(behavior) === '/api/v1/visibility*',
    );
    const incident = cacheBehaviors(dist).find((behavior) => pathOf(behavior) === '/api/v1/*');
    const time = cacheBehaviors(dist).find((behavior) => pathOf(behavior) === '/api/v1/time');
    expect(visibility?.TargetOriginId).not.toBe(incident?.TargetOriginId);
    expect(time?.CachePolicyId).toBe(CACHING_DISABLED);
    expect(incident?.CachePolicyId).toBe(CACHING_DISABLED);
    expect(visibility?.CachePolicyId).not.toBe(CACHING_DISABLED);
  });

  it('FR-WEB-01 the function rewrites extension-less app paths and leaves files and /api', () => {
    expect(rewrite('/')).toBe('/index.html');
    expect(rewrite('/drive')).toBe('/index.html');
    expect(rewrite('/index.html')).toBe('/index.html');
    expect(rewrite('/sw.js')).toBe('/sw.js');
    expect(rewrite('/workbox-abc123.js')).toBe('/workbox-abc123.js');
    expect(rewrite('/assets/index-Di8s9sK.js')).toBe('/assets/index-Di8s9sK.js');
    expect(rewrite('/console')).toBe('/console/index.html');
    expect(rewrite('/console/')).toBe('/console/index.html');
    expect(rewrite('/console/incidents')).toBe('/console/index.html');
    expect(rewrite('/console/index.html')).toBe('/console/index.html');
    expect(rewrite('/console/assets/app.js')).toBe('/console/assets/app.js');
    expect(rewrite('/api/v1/time')).toBe('/api/v1/time');
    expect(rewrite('/api/v1/visibility')).toBe('/api/v1/visibility');
    expect(rewrite('/tiles/v1/bbbbb.json')).toBe('/tiles/v1/bbbbb.json');
  });

  it('FR-WEB-01 object cache headers come from one function', () => {
    expect(cacheControlForKey('tiles/v1/bbbbb.json')).toBe(TILE_CACHE_CONTROL);
    expect(cacheControlForKey('tiles/v1/index.json')).toBe('max-age=604800');
    expect(cacheControlForKey('index.html')).toBe(SHELL_CACHE_CONTROL);
    expect(cacheControlForKey('console/index.html')).toBe('no-cache');
    expect(cacheControlForKey('sw.js')).toBe('no-cache');
    expect(cacheControlForKey('console/sw.js')).toBe('no-cache');
    expect(cacheControlForKey('workbox-abc123.js')).toBe('no-cache');
    expect(cacheControlForKey('console/workbox-abc123.js')).toBe('no-cache');
    expect(cacheControlForKey('/assets/index-Di8s9sK.js')).toBe(HASHED_ASSET_CACHE_CONTROL);
    expect(cacheControlForKey('console/assets/app.css')).toBe('max-age=31536000');
  });

  it('NFR-07 the bucket policy names this distribution only and the template has no account id', () => {
    const json = JSON.stringify(devEdge.toJSON());
    expect(json).not.toMatch(/\d{12}/);
    expect(devStage.identityPoolId).not.toBeNull();
    expect(json).not.toContain(devStage.identityPoolId ?? '');
    expect(json).not.toContain(devStage.iotEndpoint ?? '');
    expect(json).toContain('s3:GetObject');
    expect(json).toContain('s3:ListBucket');
    expect(json).toContain('cloudfront.amazonaws.com');
    expect(json).toContain('AWS:SourceArn');
    expect(json).toContain('AllowThisDistributionToList');
    expect(json).not.toContain('s3:PutObject');

    const policies = Object.values(devEdge.findResources('AWS::S3::BucketPolicy'));
    expect(policies).toHaveLength(2);
    for (const policy of policies) {
      const document = JSON.stringify(prop(policy, 'PolicyDocument'));
      expect(document).toContain('s3:GetObject');
      expect(document).toContain('s3:ListBucket');
      expect(document).not.toContain('"Action":"*"');
    }
  });

  it('NFR-07 demo retains Edge and a sandbox deletes it', () => {
    expect(edgeRemovalPolicy('demo')).toBe('retain');
    expect(edgeRemovalPolicy('dev')).toBe('destroy');
    expect(edgeRemovalPolicy('sbx-shreyas')).toBe('destroy');

    for (const type of [
      'AWS::S3::Bucket',
      'AWS::CloudFront::Distribution',
      'AWS::CloudFront::OriginAccessControl',
      'AWS::CloudFront::Function',
    ]) {
      const resources = Object.values(devEdge.findResources(type));
      expect(resources.length).toBeGreaterThan(0);
      for (const resource of resources) {
        expect(resource.DeletionPolicy).toBe('Delete');
        expect(resource.UpdateReplacePolicy).toBe('Delete');
      }
    }

    const demo = edgeSynth(loadStage('demo')).template;
    for (const type of [
      'AWS::S3::Bucket',
      'AWS::CloudFront::Distribution',
      'AWS::CloudFront::OriginAccessControl',
      'AWS::CloudFront::Function',
    ]) {
      const resources = Object.values(demo.findResources(type));
      expect(resources.length).toBeGreaterThan(0);
      for (const resource of resources) {
        expect(resource.DeletionPolicy).toBe('Retain');
        expect(resource.UpdateReplacePolicy).toBe('Retain');
      }
    }
    expect(edgeNames('demo').tiles).toBe('kohra-tiles-demo');

    const sandbox = edgeSynth(loadStage('sbx-shreyas')).template;
    for (const bucket of Object.values(sandbox.findResources('AWS::S3::Bucket'))) {
      expect(bucket.DeletionPolicy).toBe('Delete');
      expect(bucket.UpdateReplacePolicy).toBe('Delete');
    }
    const sandboxNames = Object.values(sandbox.findResources('AWS::S3::Bucket')).map((bucket) =>
      prop(bucket, 'BucketName'),
    );
    expect(sandboxNames.slice().sort()).toEqual([
      'kohra-tiles-sbx-shreyas',
      'kohra-web-sbx-shreyas',
    ]);
  });

  it('NFR-07 a URL is not accepted as an API hostname', () => {
    expect(() =>
      edgeSynth({ ...devStage, visibilityApiDomain: 'https://visibility.example.com' }),
    ).toThrow(/hostname/);
    expect(() => edgeSynth({ ...devStage, incidentApiDomain: 'incident.example.com/api' })).toThrow(
      /hostname/,
    );
  });
});

function edgeSynth(stage: StageConfig): { stack: EdgeStack; template: Template } {
  const stack = new EdgeStack(new App(), 'Edge', {
    stackName: `Kohra-${stage.stage}-Edge`,
    env: { region: stage.region },
    stageConfig: stage,
  });
  return { stack, template: Template.fromStack(stack) };
}

function rewrite(uri: string): string {
  const handler = runInNewContext(`${SPA_FUNCTION_CODE}\nhandler;`) as (event: {
    request: { uri: string };
  }) => { uri: string };
  return handler({ request: { uri } }).uri;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function prop(resource: unknown, key: string): unknown {
  return record(record(resource)?.Properties)?.[key];
}

function distributionConfig(template: Template): Record<string, unknown> {
  const resources = Object.values(template.findResources('AWS::CloudFront::Distribution'));
  expect(resources).toHaveLength(1);
  const dist = prop(resources[0], 'DistributionConfig');
  if (!isRecord(dist)) throw new Error('distribution config missing');
  return dist;
}

function cacheBehaviors(dist: Record<string, unknown>): Record<string, unknown>[] {
  const value = dist.CacheBehaviors;
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function pathOf(behavior: Record<string, unknown> | undefined): string {
  return typeof behavior?.PathPattern === 'string' ? behavior.PathPattern : '';
}

function functionEvents(behavior: Record<string, unknown> | undefined): string[] {
  const value = behavior?.FunctionAssociations;
  if (!Array.isArray(value)) return [];
  return value
    .filter(isRecord)
    .map((item) => item.EventType)
    .filter((event): event is string => typeof event === 'string');
}

function customOriginDomains(dist: Record<string, unknown>): string[] {
  const value = dist.Origins;
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((origin) => {
    if (origin.CustomOriginConfig === undefined) return [];
    return typeof origin.DomainName === 'string' ? [origin.DomainName] : [];
  });
}

function functionCode(template: Template): string {
  const resources = Object.values(template.findResources('AWS::CloudFront::Function'));
  expect(resources).toHaveLength(1);
  const code = prop(resources[0], 'FunctionCode');
  if (typeof code !== 'string') throw new Error('function code missing');
  return code;
}
