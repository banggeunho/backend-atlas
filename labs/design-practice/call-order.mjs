import { Overloaded } from './gate.mjs';

export const createCallOrder = (deps) => {
  const { request, maxCalls } = deps;
  let calls = 0;

  return async (order, key, deadline) => {
    const left = Math.min(
      1200, deadline - Date.now());
    // DB 상한 450ms + 전달 여유 50ms
    if (left < 500 || calls >= maxCalls)
      throw new Overloaded();
    calls += 1;
    try {
      return await request(order, {
        signal: AbortSignal.timeout(left),
        headers: {
          'idempotency-key': key,
          'x-timeout-ms': `${left - 50}`,
        },
      });
    } finally {
      calls -= 1;
    }
  };
};
