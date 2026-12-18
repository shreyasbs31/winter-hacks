import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { loadStage } from '../lib/stage';

describe('Incident stack (Gate 0)', () => {
  it('FR-SOS-06 uses Kohra-<stage>-Incident stack name and carries project and stage tags', () => {
    const app = new App({ analyticsReporting: true });
    const { incident } = buildApp(app, loadStage('sbx-muhir'));
    const assembly = app.synth();
    expect(incident.stackName).toBe('Kohra-sbx-muhir-Incident');
    expect(incident.region).toBe('ap-south-1');
    expect(incident.tags.tagValues()).toEqual({
      project: 'kohra',
      stage: 'sbx-muhir',
    });
    expect(assembly.getStackArtifact(incident.artifactId).tags).toEqual({
      project: 'kohra',
      stage: 'sbx-muhir',
    });
  });

  it('NFR-11 synthesises cleanly with no IAM users or access keys', () => {
    const app = new App({ analyticsReporting: true });
    const { incident } = buildApp(app, loadStage('sbx-muhir'));
    const template = Template.fromStack(incident);
    template.resourceCountIs('AWS::IAM::User', 0);
    template.resourceCountIs('AWS::IAM::AccessKey', 0);
  });
});
