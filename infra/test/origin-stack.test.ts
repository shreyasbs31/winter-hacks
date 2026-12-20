import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { config, type StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  HASHED_ASSET_CACHE_CONTROL,
  SHELL_CACHE_CONTROL,
  TILE_CACHE_CONTROL,
} from '../lib/edge-cache';
import {
  ORIGIN_HANDLER_CODE,
  ORIGIN_LAMBDA_RESPONSE_BYTES,
  ORIGIN_MAX_OBJECT_BYTES,
  OriginStack,
  contentTypeForKey,
  originBucketForPath,
  originCacheControl,
  originNames,
  originObjectKey,
  originPayloadTooLarge,
  originRemovalPolicy,
  originRewritePath,
} from '../lib/origin-stack';
import { loadStage } from '../lib/stage';

const devStage = loadStage('dev');
const { stack: devStack, template: devOrigin } = originSynth(devStage);

describe('Origin stack', () => {
  it('FR-WEB-01 Origin is one Mumbai HTTP API with distinct private buckets and no CloudFront', () => {
    expect(devStack.stackName).toBe('Kohra-dev-Origin');
    expect(devStack.node.id).toBe('Origin');
    expect(devStack.dependencies).toEqual([]);
    expect(devStack.region).toBe('ap-south-1');

    const names = originNames('dev');
    expect(names.tiles).toBe('kohra-origin-tiles-dev');
    expect(names.web).toBe('kohra-origin-web-dev');
    expect(names.tiles).not.toBe('kohra-tiles-dev');
    expect(names.web).not.toBe('kohra-web-dev');

    devOrigin.resourceCountIs('AWS::S3::Bucket', 2);
    devOrigin.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
    expect(Object.keys(devOrigin.findResources('AWS::Lambda::Function')).length).toBeGreaterThan(0);
    devOrigin.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: config.ops.logRetentionDays,
    });
    devOrigin.resourceCountIs('AWS::CloudFront::Distribution', 0);
    devOrigin.resourceCountIs('AWS::CloudFront::Function', 0);
    devOrigin.resourceCountIs('AWS::CloudFront::OriginAccessControl', 0);

    for (const bucketName of [names.tiles, names.web]) {
      devOrigin.hasResource('AWS::S3::Bucket', {
        Properties: {
          BucketName: bucketName,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            BlockPublicPolicy: true,
            IgnorePublicAcls: true,
            RestrictPublicBuckets: true,
          },
        },
      });
    }

    devOrigin.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      Name: names.api,
      ProtocolType: 'HTTP',
    });
    devOrigin.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: names.handler,
      Runtime: 'nodejs22.x',
      Handler: 'index.handler',
      Environment: {
        Variables: {
          VISIBILITY_API_DOMAIN: devStage.visibilityApiDomain ?? '',
          INCIDENT_API_DOMAIN: devStage.incidentApiDomain ?? '',
          MAX_OBJECT_BYTES: String(ORIGIN_MAX_OBJECT_BYTES),
        },
      },
    });
    const lambdaJson = JSON.stringify(devOrigin.findResources('AWS::Lambda::Function'));
    expect(lambdaJson).toContain('TILES_BUCKET');
    expect(lambdaJson).toContain('WEB_BUCKET');
    expect(lambdaJson).toContain('TILE_BUILDER_FUNCTION');
    expect(lambdaJson).toContain('Tiles');
    expect(lambdaJson).toContain('Web');
    expect(names.builder).toBe('kohra-origin-tiles-build-dev');
    devOrigin.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: names.builder,
      Runtime: 'nodejs22.x',
      Handler: 'index.handler',
      Timeout: 28,
    });

    const outputs = devOrigin.findOutputs('OriginDomain');
    expect(Object.keys(outputs)).toHaveLength(1);
    const originDomain = outputs.OriginDomain;
    expect(JSON.stringify(originDomain?.Value)).toContain('Fn::Select');
    expect(JSON.stringify(originDomain?.Value)).not.toContain('https://');
    expect(JSON.stringify(devOrigin.toJSON())).not.toContain('cloudfront.amazonaws.com');
  });

  it('FR-WEB-01 synthesises without AWS credentials and without Visibility or Incident stacks', () => {
    const json = JSON.stringify(devOrigin.toJSON());
    expect(json.replace(/[a-f0-9]{64}/g, '')).not.toMatch(/\d{12}/);
    expect(devStack.dependencies).toEqual([]);
    expect(json).not.toContain('visibility.example.com');
    expect(devStage.visibilityApiDomain).not.toBeNull();
    expect(devStage.incidentApiDomain).not.toBeNull();
  });

  it('FR-WEB-01 API hostnames are passed to Lambda only when the stage file sets them', () => {
    const empty = originSynth({
      ...devStage,
      visibilityApiDomain: null,
      incidentApiDomain: null,
    }).template;
    empty.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: originNames('dev').handler,
      Environment: {
        Variables: {
          VISIBILITY_API_DOMAIN: '',
          INCIDENT_API_DOMAIN: '',
        },
      },
    });
    const both = originSynth({
      ...devStage,
      visibilityApiDomain: 'visibility.example.com',
      incidentApiDomain: 'incident.example.com',
    }).template;
    both.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: {
          VISIBILITY_API_DOMAIN: 'visibility.example.com',
          INCIDENT_API_DOMAIN: 'incident.example.com',
        },
      },
    });
    expect(() =>
      originSynth({ ...devStage, visibilityApiDomain: 'https://visibility.example.com' }),
    ).toThrow(/hostname/);
  });

  it('FR-WEB-01 extension-less app paths fall back to index.html and missing tiles compile on demand', () => {
    expect(originRewritePath('/')).toBe('/index.html');
    expect(originRewritePath('/drive')).toBe('/index.html');
    expect(originRewritePath('/console')).toBe('/console/index.html');
    expect(originRewritePath('/console/incidents')).toBe('/console/index.html');
    expect(originRewritePath('/console/assets/app.js')).toBe('/console/assets/app.js');
    expect(originRewritePath('/api/v1/time')).toBe('/api/v1/time');
    expect(originRewritePath('/tiles/v1/bbbbb.json')).toBe('/tiles/v1/bbbbb.json');
    expect(originBucketForPath('/tiles/v1/missing.json')).toBe('tiles');
    expect(originObjectKey('/tiles/v1/missing.json')).toBe('tiles/v1/missing.json');
    expect(ORIGIN_HANDLER_CODE).toContain("json(404, { error: 'not found'");
    expect(ORIGIN_HANDLER_CODE).toContain('TILE_BUILDER_FUNCTION');
    expect(ORIGIN_HANDLER_CODE).toContain('maybeBuildTile');
    expect(ORIGIN_HANDLER_CODE).toContain("require('@aws-sdk/client-lambda')");
    expect(ORIGIN_HANDLER_CODE).not.toContain("rewrite('/tiles");
  });

  it('FR-WEB-01 object cache headers and content types match the Edge rules', () => {
    expect(originCacheControl('/tiles/v1/bbbbb.json')).toBe(TILE_CACHE_CONTROL);
    expect(originCacheControl('/')).toBe(SHELL_CACHE_CONTROL);
    expect(originCacheControl('/index.html')).toBe('no-cache');
    expect(originCacheControl('/sw.js')).toBe('no-cache');
    expect(originCacheControl('/assets/index-Di8s9sK.js')).toBe(HASHED_ASSET_CACHE_CONTROL);
    expect(contentTypeForKey('index.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeForKey('tiles/v1/bbbbb.json')).toBe('application/json');
    expect(contentTypeForKey('assets/app.js')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeForKey('assets/maplibre-gl-worker.mjs')).toBe(
      'text/javascript; charset=utf-8',
    );
    expect(contentTypeForKey('audio/en-IN/on.wav')).toBe('audio/wav');
    expect(contentTypeForKey('clip.mp4')).toBe('video/mp4');
    expect(ORIGIN_HANDLER_CODE).toContain("ext === '.js' || ext === '.mjs'");
    expect(ORIGIN_HANDLER_CODE).toContain("ext === '.wav'");
    expect(ORIGIN_HANDLER_CODE).toContain("declaredType !== 'application/octet-stream'");
    expect(ORIGIN_HANDLER_CODE).toContain('problem\\+json');
    expect(ORIGIN_HANDLER_CODE).toContain(TILE_CACHE_CONTROL);
    expect(ORIGIN_HANDLER_CODE).toContain(SHELL_CACHE_CONTROL);
    expect(ORIGIN_HANDLER_CODE).toContain(HASHED_ASSET_CACHE_CONTROL);
  });

  it('FR-WEB-01 an oversized object returns 502 rather than a truncated body', () => {
    expect(originPayloadTooLarge(ORIGIN_MAX_OBJECT_BYTES)).toBe(false);
    expect(originPayloadTooLarge(ORIGIN_MAX_OBJECT_BYTES + 1)).toBe(true);
    expect(ORIGIN_MAX_OBJECT_BYTES).toBeLessThan(ORIGIN_LAMBDA_RESPONSE_BYTES);
    expect(ORIGIN_HANDLER_CODE).toContain('object exceeds Lambda and API Gateway payload limits');
    expect(ORIGIN_HANDLER_CODE).toContain('return tooLarge');
    expect(ORIGIN_HANDLER_CODE).not.toContain('subarray(0');
    expect(ORIGIN_HANDLER_CODE).toContain(String(config.vis.cacheCfMin * 60));
    expect(ORIGIN_HANDLER_CODE).toContain('upstream.status !== 200');
    expect(ORIGIN_HANDLER_CODE).toContain("outHeaders['cache-control'] = 'no-store'");
  });

  it('NFR-06 Origin gzips or Brotli-compresses text and tile JSON when the client accepts it', () => {
    expect(ORIGIN_HANDLER_CODE).toContain("require('zlib')");
    expect(ORIGIN_HANDLER_CODE).toContain('gzipSync');
    expect(ORIGIN_HANDLER_CODE).toContain('brotliCompressSync');
    expect(ORIGIN_HANDLER_CODE).toContain("vary: 'Accept-Encoding'");
    expect(ORIGIN_HANDLER_CODE).toContain('acceptEncoding(event)');
  });

  it('NFR-07 demo retains Origin buckets and a sandbox deletes them', () => {
    expect(originRemovalPolicy('demo')).toBe('retain');
    expect(originRemovalPolicy('dev')).toBe('destroy');
    for (const bucket of Object.values(devOrigin.findResources('AWS::S3::Bucket'))) {
      expect(bucket.DeletionPolicy).toBe('Delete');
    }
    expect(JSON.stringify(devOrigin.toJSON())).toContain('Custom::S3AutoDeleteObjects');
    const demo = originSynth(loadStage('demo')).template;
    const demoNames = Object.values(demo.findResources('AWS::S3::Bucket')).map((bucket) => {
      const props = bucket.Properties as { BucketName?: string } | undefined;
      return props?.BucketName;
    });
    expect(demoNames.slice().sort()).toEqual(['kohra-origin-tiles-demo', 'kohra-origin-web-demo']);
    for (const bucket of Object.values(demo.findResources('AWS::S3::Bucket'))) {
      expect(bucket.DeletionPolicy).toBe('Retain');
    }
    expect(JSON.stringify(demo.toJSON())).not.toContain('Custom::S3AutoDeleteObjects');
  });
});

function originSynth(stage: StageConfig): { stack: OriginStack; template: Template } {
  const stack = new OriginStack(new App(), 'Origin', {
    stackName: `Kohra-${stage.stage}-Origin`,
    env: { region: stage.region },
    stageConfig: stage,
  });
  return { stack, template: Template.fromStack(stack) };
}
