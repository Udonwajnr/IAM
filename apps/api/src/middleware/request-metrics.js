const PARAMETER = /^\{.+\}$/;

/**
 * Finds the documented path that a request belongs to. Only those become
 * labels, because a caller can put anything in a path, and every new value
 * would add a time series.
 */
export function createRouteLookup(paths) {
  const byLength = new Map();
  for (const path of paths) {
    const segments = path.split('/');
    const known = byLength.get(segments.length) ?? [];
    byLength.set(segments.length, [...known, { path, segments }]);
  }
  // Fixed segments first, so that `/audit-logs/export` is not taken for an ID.
  const count = ({ segments }) => segments.filter((segment) => PARAMETER.test(segment)).length;
  for (const routes of byLength.values()) routes.sort((a, b) => count(a) - count(b));

  return (path) => {
    const actual = path.split('/');
    const found = byLength
      .get(actual.length)
      ?.find(({ segments }) =>
        segments.every((segment, index) => PARAMETER.test(segment) || segment === actual[index]),
      );
    return found?.path ?? 'other';
  };
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);

/** Measures every request, from here until the answer has been sent. */
export function createRequestMetrics({ metrics, findRoute }) {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    const path = req.path;
    res.once('close', () => {
      metrics.observeRequest({
        method: METHODS.has(req.method) ? req.method : 'OTHER',
        route: findRoute(path),
        // 499: the client went away before it had the answer.
        status: res.writableFinished ? res.statusCode : 499,
        seconds: Number(process.hrtime.bigint() - start) / 1e9,
      });
    });
    next();
  };
}
