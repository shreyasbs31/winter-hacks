import { BUNDLING_STACKS, CONTEXT_ENV } from 'aws-cdk-lib/cx-api';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    env: { [CONTEXT_ENV]: JSON.stringify({ [BUNDLING_STACKS]: [] }) },
  },
});
