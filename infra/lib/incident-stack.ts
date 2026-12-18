import { Stack, type StackProps } from 'aws-cdk-lib';
import type { StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';

export interface IncidentStackProps extends StackProps {
  readonly stage: StageConfig;
}

/** Muhir-owned Incident Service stack (Gate 0 empty placeholder; populated in M-09). */
export class IncidentStack extends Stack {
  constructor(scope: Construct, id: string, props: IncidentStackProps) {
    super(scope, id, props);
  }
}
