import pino from 'pino';
import { createHealthService } from '../../src/modules/health/health.service.js';

it('treats a dependency that never answers as down', async () => {
  const service = createHealthService({
    checks: { postgres: () => new Promise(() => {}) },
    logger: pino({ level: 'silent' }),
    timeoutMs: 20,
  });

  await expect(service.checkReadiness()).resolves.toEqual({
    ready: false,
    dependencies: { postgres: 'down' },
  });
});
