// 창고 두 곳의 재고를 옮긴다. 창고마다 락이 하나씩 있다.
import { LockTimeout, Mutex } from './mutex.mjs';

const STRIDE = 32;
const TRY_MS = 20;

export const createWarehouses = () => ({
  stock: new Int32Array(new SharedArrayBuffer(8)).fill(1000),
  locks: new Int32Array(new SharedArrayBuffer(2 * STRIDE * 4)),
});

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export const createTransfer = ({ stock, locks }, { holdMs = 0, random = Math.random } = {}) => {
  const mutexes = [0, 1].map((i) => new Mutex(locks, i * STRIDE));
  const move = (from, to) => {
    stock[from] -= 1;
    stock[to] += 1;
  };
  const both = (first, second, task, timeoutMs) =>
    mutexes[first].run(() => {
      if (holdMs) pause(holdMs);
      mutexes[second].run(task, timeoutMs);
    }, timeoutMs);

  const inGivenOrder = (from, to) => both(from, to, () => move(from, to));
  const inNumberOrder = (from, to) => both(Math.min(from, to), Math.max(from, to), () => move(from, to));
  // 두 번째 락을 얻지 못하면 첫 번째도 놓고, 서로 다른 시간만큼 쉰 뒤 처음부터 한다.
  const withTimeout = (from, to, triesLeft = 50) => {
    try {
      return both(from, to, () => move(from, to), TRY_MS);
    } catch (error) {
      if (!(error instanceof LockTimeout) || triesLeft === 0) throw error;
    }
    pause(1 + random() * TRY_MS);
    return withTimeout(from, to, triesLeft - 1);
  };
  return { inGivenOrder, inNumberOrder, withTimeout };
};
