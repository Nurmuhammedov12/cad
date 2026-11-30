export function rafThrottle<A extends unknown[]>(fn: (...args: A) => void): ((...args: A) => void) & { cancel: () => void; flush: () => void } {
  let frame = 0;
  let lastArgs: A | null = null;

  const run = () => {
    frame = 0;
    if (lastArgs) {
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    }
  };

  const throttled = (...args: A) => {
    lastArgs = args;
    if (!frame) frame = requestAnimationFrame(run);
  };
  throttled.cancel = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastArgs = null;
  };
  throttled.flush = () => {
    if (frame) cancelAnimationFrame(frame);
    run();
  };
  return throttled;
}
