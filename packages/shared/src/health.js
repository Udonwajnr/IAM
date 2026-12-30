export const HEALTH_PATHS = Object.freeze({
  /** The short form of LIVE, for simple checks. */
  ROOT: '/health',
  LIVE: '/health/live',
  READY: '/health/ready',
});

export const HEALTH_STATUS = Object.freeze({
  OK: 'ok',
  UNAVAILABLE: 'unavailable',
});

export const DEPENDENCY_STATUS = Object.freeze({
  UP: 'up',
  DOWN: 'down',
});
