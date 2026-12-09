// One screen load with a time limit (pure, no React). Every load ends in exactly one of
// onData / onError, so a spinner can always be cleared: a request that never answers becomes
// an error ("timeout") the screen can offer a Retry for. The returned cancel() is for effect
// cleanup: after it, neither callback runs (no setState after the screen is gone).
import { withTimeout } from "../../perps/utils/async";

export const LOAD_TIMEOUT_MS = 12000;

export const startLoad = (load, { timeoutMs = LOAD_TIMEOUT_MS, onData, onError } = {}) => {
  let alive = true;
  withTimeout(Promise.resolve().then(load), timeoutMs).then(
    (v) => {
      if (alive && onData) onData(v);
    },
    (e) => {
      if (alive && onError) onError(e);
    }
  );
  return () => {
    alive = false;
  };
};
