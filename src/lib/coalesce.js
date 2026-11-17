// Runs at most one `run(opts)` at a time. A call made while a run is in
// flight shares its result, unless `needsFreshRun(opts)` says that call must
// see a run that starts after it (e.g. a forced refetch after the settings
// changed). Such calls share a single follow-up run, queued to start when
// the current one ends, so it reads the new settings.
export function coalesce(run, needsFreshRun = () => false) {
  let current = null;
  let next = null;

  function start(opts) {
    current = Promise.resolve()
      .then(() => run(opts))
      .finally(() => {
        current = null;
      });
    return current;
  }

  return function call(opts = {}) {
    if (!current) return start(opts);
    if (!needsFreshRun(opts)) return next ?? current;
    if (!next) {
      next = current
        .catch(() => {})
        .then(() => {
          next = null;
          return call(opts);
        });
    }
    return next;
  };
}
