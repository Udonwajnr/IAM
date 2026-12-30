import { HEALTH_PATHS, HEALTH_STATUS } from '@identityhub/shared';
import { Router } from 'express';

export function createHealthRouter({ healthService }) {
  const router = Router();

  // Liveness: the process can serve requests. Deliberately ignores dependencies,
  // so a database outage does not make an orchestrator restart healthy processes.
  for (const path of [HEALTH_PATHS.ROOT, HEALTH_PATHS.LIVE]) {
    router.get(path, (_req, res) => {
      res.set('Cache-Control', 'no-store').json({ status: HEALTH_STATUS.OK });
    });
  }

  // Readiness: the process and everything it depends on can handle traffic.
  router.get(HEALTH_PATHS.READY, async (_req, res) => {
    const { ready, dependencies } = await healthService.checkReadiness();
    res
      .status(ready ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json({ status: ready ? HEALTH_STATUS.OK : HEALTH_STATUS.UNAVAILABLE, dependencies });
  });

  return router;
}
