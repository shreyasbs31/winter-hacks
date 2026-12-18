import { runInNewContext } from 'node:vm';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import type { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import {
  HASHED_ASSET_CACHE_CONTROL,
  SHELL_CACHE_CONTROL,
  TILE_CACHE_CONTROL,
  cacheControlForKey,
} from '../lib/edge-cache';
import { SPA_FUNCTION_CODE, EdgeStack, edgeNames, edgeRemovalPolicy } from '../lib/edge-stack';
import { loadStage } from '../lib/stage';

const devStage = loadStage('dev');
const devApp = buildApp(new App(), devStage);
const devEdge = Template.fromStack(devApp.edge);

describe('Edge stack', () => {
  it('FR-WEB-01 dev serves tiles and the apps from one PriceClass_200 distribution', () => {
    expect(devApp.edge.stackName).toBe('Kohra-dev-Edge');
    expect(devApp.edge.dependencies).toEqual([]);
    expect(devApp.ci.stackName).toBe('KohraCi');
    expect(devApp.identity.stackName).toBe('Kohra-dev-Identity');
    expect(devApp.messaging.stackName).toBe('Kohra-dev-Messaging');
    expect(devApp.hazard.stackName).toBe('Kohra-dev-Hazard');

    const names = edgeNames('dev');
    devEdge.resourceCountIs('AWS::S3::Bucket', 2);
    devEdge.resourceCountIs('AWS::CloudFront::Distribution', 1);
    devEdge.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    devEdge.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
    devEdge.resourceCountIs('AWS::CloudFront::Function', 1);
    devEdge.resourceCountIs('AWS::CloudFront::CachePolicy', 0);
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

    const config = distributionConfig(devEdge);
    expect(config.PriceClass).toBe('PriceClass_200');
    expect(config.Aliases).toBeUndefined();
    expect(config.ViewerCertificate).toBeUndefined();
    expect(JSON.stringify(config)).not.toContain('TLSv1.2_2021');
    expect(JSON.stringify(config)).not.toContain('AcmCertificate');
    expect(JSON.stringify(devEdge.toJSON())).not.toContain('WebsiteConfiguration');
    devEdge.hasOutput('TilesBucket', {});
    devEdge.hasOutput('WebBucket', {});
    devEdge.hasOutput('DistributionDomain', {});
  });

  it('FR-WEB-01 tiles have no function and dev has no API behaviour', () => {
    const config = distributionConfig(devEdge);
    const extra = cacheBehaviors(config);
    const paths = extra.map(pathOf);
    expect(paths).toEqual(['/tiles/*', '/console/*']);
    expect(JSON.stringify(config)).not.toContain('/api/v1');
    expect(customOriginDomains(config)).toEqual([]);

    const tiles = extra.find((behavior) => pathOf(behavior) === '/tiles/*');
    const consoleBehaviour = extra.find((behavior) => pathOf(behavior) === '/console/*');
    const fallback = record(config.DefaultCacheBehavior);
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

    const code = functionCode(devEdge);
    expect(code).toBe(SPA_FUNCTION_CODE);
    expect(code).not.toContain('tiles');
    expect(JSON.stringify(devEdge.findResources('AWS::CloudFront::Function'))).toContain(
      'cloudfront-js-2.0',
    );
  });

  it('FR-WEB-01 a visibility hostname adds its two paths and no incident origin', () => {
    const template = edgeTemplate({
      ...devStage,
      visibilityApiDomain: 'visibility.example.com',
    });
    const config = distributionConfig(template);
    const paths = cacheBehaviors(config).map(pathOf);
    expect(paths.indexOf('/api/v1/visibility*')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/api/v1/time')).toBeGreaterThanOrEqual(0);
    expect(paths).not.toContain('/api/v1/*');
    expect(customOriginDomains(config)).toEqual(['visibility.example.com']);
    expect(JSON.stringify(config)).not.toContain('incident.example.com');

    const visibility = cacheBehaviors(config).find(
      (behavior) => pathOf(behavior) === '/api/v1/visibility*',
    );
    const time = cacheBehaviors(config).find((behavior) => pathOf(behavior) === '/api/v1/time');
    expect(visibility?.TargetOriginId).toBe(time?.TargetOriginId);
    expect(functionEvents(visibility)).toEqual([]);
    expect(functionEvents(time)).toEqual([]);
    expect(template.findResources('AWS::CloudFront::CachePolicy')).toEqual({});
  });

  it('FR-WEB-01 an incident hostname adds the catch-all and no visibility origin', () => {
    const config = distributionConfig(
      edgeTemplate({ ...devStage, incidentApiDomain: 'incident.example.com' }),
    );
    const paths = cacheBehaviors(config).map(pathOf);
    expect(paths).toContain('/api/v1/*');
    expect(paths).not.toContain('/api/v1/visibility*');
    expect(paths).not.toContain('/api/v1/time');
    expect(customOriginDomains(config)).toEqual(['incident.example.com']);
    const incident = cacheBehaviors(config).find((behavior) => pathOf(behavior) === '/api/v1/*');
    expect(functionEvents(incident)).toEqual([]);
    expect(JSON.stringify(incident?.AllowedMethods)).toContain('POST');
  });

  it('FR-WEB-01 visibility paths are listed before the incident catch-all', () => {
    const config = distributionConfig(
      edgeTemplate({
        ...devStage,
        visibilityApiDomain: 'visibility.example.com',
        incidentApiDomain: 'incident.example.com',
      }),
    );
    const paths = cacheBehaviors(config).map(pathOf);
    const catchAll = paths.indexOf('/api/v1/*');
    expect(paths.indexOf('/api/v1/visibility*')).toBeLessThan(catchAll);
    expect(paths.indexOf('/api/v1/time')).toBeLessThan(catchAll);
    expect(customOriginDomains(config).sort()).toEqual([
      'incident.example.com',
      'visibility.example.com',
    ]);
    const visibility = cacheBehaviors(config).find(
      (behavior) => pathOf(behavior) === '/api/v1/visibility*',
    );
    const incident = cacheBehaviors(config).find((behavior) => pathOf(behavior) === '/api/v1/*');
    expect(visibility?.TargetOriginId).not.toBe(incident?.TargetOriginId);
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

    const demo = edgeTemplate(loadStage('demo'));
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

    const sandbox = edgeTemplate(loadStage('sbx-shreyas'));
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
      edgeTemplate({ ...devStage, visibilityApiDomain: 'https://visibility.example.com' }),
    ).toThrow(/hostname/);
    expect(() =>
      edgeTemplate({ ...devStage, incidentApiDomain: 'incident.example.com/api' }),
    ).toThrow(/hostname/);
  });

  it('NFR-07 Hazard still synthesizes with the sweeper and does not grant hz', () => {
    const hazard = Template.fromStack(devApp.hazard);
    expect(devApp.hazard.stackName).toBe('Kohra-dev-Hazard');
    expect(devApp.hazard.dependencies.map((dep) => dep.stackName)).toContain('Kohra-dev-Messaging');
    hazard.hasResourceProperties('AWS::Scheduler::Schedule', { Name: 'kohra-sweeper-dev' });
    hazard.hasResourceProperties('AWS::Lambda::Function', { FunctionName: 'kohra-sweeper-dev' });
    const json = JSON.stringify(hazard.toJSON());
    expect(json).not.toContain('kohra/v1/dev/hz');
    expect(json).not.toMatch(/arn:aws:[a-z0-9-]+:ap-south-1:\d{12}:/);
    expect(Template.fromStack(devApp.ci).toJSON()).toBeTruthy();
    expect(Template.fromStack(devApp.identity).toJSON()).toBeTruthy();
    expect(Template.fromStack(devApp.messaging).toJSON()).toBeTruthy();
  });
});

function edgeTemplate(stage: StageConfig): Template {
  return Template.fromStack(
    new EdgeStack(new App(), 'Edge', {
      stackName: `Kohra-${stage.stage}-Edge`,
      stageConfig: stage,
    }),
  );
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
  const config = prop(resources[0], 'DistributionConfig');
  if (!isRecord(config)) throw new Error('distribution config missing');
  return config;
}

function cacheBehaviors(config: Record<string, unknown>): Record<string, unknown>[] {
  const value = config.CacheBehaviors;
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

function customOriginDomains(config: Record<string, unknown>): string[] {
  const value = config.Origins;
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
