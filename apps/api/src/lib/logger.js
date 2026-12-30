import pino from 'pino';

/**
 * Keeps an allowlist of error fields. Database errors carry the rejected row in
 * `meta`, which can include password hashes, tokens and personal data.
 */
export function serializeError(err) {
  // pino-http passes an already serialized object, pino passes the error itself.
  const serialized = pino.stdSerializers.err(err);
  if (serialized === null || typeof serialized !== 'object') return serialized;
  const { type, message, stack, code } = serialized;
  return { type, message, stack, code };
}

/** JSON, or text for people when `pretty`. Every line says which service and where. */
export function createLogger({ level, pretty = false, environment }, destination) {
  const options = {
    level,
    base: { service: 'identityhub-api', environment },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: serializeError },
    ...(pretty && {
      transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname,service,environment' } },
    }),
  };
  return destination ? pino(options, destination) : pino(options);
}
