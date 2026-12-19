import { createHash } from 'node:crypto';
import { config } from '@kohra/core/contracts';

/**
 * Salted warned-device id (Q19, Q35). The salt is the CloudFormation stack id, passed in the
 * Lambda environment, so it is never in the repo. Followers only ever see the count.
 */
export function hashWarnedId(salt: string, did: string): string {
  return createHash('sha256')
    .update(salt)
    .update('\0')
    .update(did)
    .digest('hex')
    .slice(0, config.hazard.warnedByHashHexLen);
}
