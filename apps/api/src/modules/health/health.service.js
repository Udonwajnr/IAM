import { DEPENDENCY_STATUS } from '@identityhub/shared';
import { withTimeout } from '../../lib/with-timeout.js';

const CHECK_TIMEOUT_MS = 2_000;

/** @param checks Map of dependency name to an async function that rejects when it is down. */
export function createHealthService({ checks, logger, timeoutMs = CHECK_TIMEOUT_MS }) {
  async function runCheck([name, check]) {
    try {
      await withTimeout(check(), timeoutMs);
      return [name, DEPENDENCY_STATUS.UP];
    } catch (err) {
      logger.warn({ err, dependency: name }, 'Readiness check failed');
      return [name, DEPENDENCY_STATUS.DOWN];
    }
  }

  return {
    async checkReadiness() {
      const results = await Promise.all(Object.entries(checks).map(runCheck));
      return {
        ready: results.every(([, status]) => status === DEPENDENCY_STATUS.UP),
        dependencies: Object.fromEntries(results),
      };
    },
  };
}
