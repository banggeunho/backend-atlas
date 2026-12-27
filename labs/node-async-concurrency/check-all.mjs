import { mapLimit } from './map-limit.mjs';

// 하나의 실패는 모아 두고 계속한다. 부른 쪽이 떠나면(left) 전체를 멈춘다.
// mapLimit은 부를 때마다 따로 세므로, 대조를 한 번에 하나만 받아 프로세스 전체의 합도 max를 넘지 않게 한다.
export const createChecker = ({ max, fetchOne, timeoutMs = 2_000 }) => {
  let running = false;

  const checkOne = (failed) => async (id, stop) => {
    try {
      return await fetchOne(id, { signal: AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]) });
    } catch (error) {
      if (stop.aborted) throw error;
      failed.push(id);
    }
  };
  return async (ids, left) => {
    if (running) throw new Error('이미 대조 중');
    running = true;
    const failed = [];
    try {
      return { stocks: await mapLimit(ids, max, checkOne(failed), left), failed };
    } finally {
      running = false;
    }
  };
};
