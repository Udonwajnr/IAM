/**
 * Runs a task again and again, never twice at the same time. A failure is
 * reported and the next run goes on as planned.
 *
 * @param onRun Called with whether each run succeeded.
 */
export function createPeriodicJob({ name, intervalMs, run, logger, onRun = () => {} }) {
  let timer;
  let current = Promise.resolve();

  async function runOnce() {
    try {
      await run();
      onRun(true);
    } catch (err) {
      logger.error({ err, job: name }, 'Background job failed');
      onRun(false);
    }
  }

  function schedule() {
    timer = setTimeout(() => {
      current = runOnce().then(() => {
        if (timer) schedule();
      });
    }, intervalMs);
    // Waiting for the next run does not keep the process alive.
    timer.unref();
  }

  return {
    start: schedule,
    /** Waits for a run that has begun. */
    async close() {
      clearTimeout(timer);
      timer = undefined;
      await current;
    },
  };
}
