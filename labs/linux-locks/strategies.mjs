import { PRODUCTS, parse } from './events.mjs';
import { Mutex } from './mutex.mjs';

const SHARDS = 16;
const BATCH = 1000;
// 락끼리 같은 캐시 라인에 놓이지 않게 128바이트씩 띄운다.
const LOCK_STRIDE = 32;

export const createShared = (threads) => ({
  counts: new Int32Array(new SharedArrayBuffer(PRODUCTS * 4)),
  locks: new Int32Array(new SharedArrayBuffer(SHARDS * LOCK_STRIDE * 4)),
  own: new Int32Array(new SharedArrayBuffer(PRODUCTS * threads * 4)),
});

const mutexes = (shared) => Array.from({ length: SHARDS }, (_, i) => new Mutex(shared.locks, i * LOCK_STRIDE));
const nothing = () => {};

// 해석한 번호를 모았다가 BATCH건마다 한꺼번에 넘긴다.
const collect = (handOver) => {
  let batch = [];
  const flush = () => {
    if (batch.length) handOver(batch);
    batch = [];
  };
  return {
    record: (line) => {
      batch.push(parse(line));
      if (batch.length === BATCH) flush();
    },
    finish: flush,
  };
};

// 각 방식은 기록 한 줄을 집계하는 record와, 끝날 때 남은 것을 넘기는 finish를 돌려준다.
export const STRATEGIES = {
  none: ({ counts }) => ({
    record: (line) => { counts[parse(line)] += 1; },
    finish: nothing,
  }),
  whole: (shared) => {
    const [mutex] = mutexes(shared);
    return {
      record: (line) => mutex.run(() => { shared.counts[parse(line)] += 1; }),
      finish: nothing,
      waits: () => mutex.waits,
    };
  },
  short: (shared) => {
    const [mutex] = mutexes(shared);
    return {
      record: (line) => {
        const product = parse(line);
        mutex.run(() => { shared.counts[product] += 1; });
      },
      finish: nothing,
      waits: () => mutex.waits,
    };
  },
  sharded: (shared) => {
    const all = mutexes(shared);
    return {
      record: (line) => {
        const product = parse(line);
        all[product % SHARDS].run(() => { shared.counts[product] += 1; });
      },
      finish: nothing,
      waits: () => all.reduce((sum, m) => sum + m.waits, 0),
    };
  },
  // 락은 하나 그대로 두고, 1,000건을 모아 한 번만 얻는다.
  batched: (shared) => {
    const [mutex] = mutexes(shared);
    const add = (batch) => mutex.run(() => batch.forEach((product) => { shared.counts[product] += 1; }));
    return { ...collect(add), waits: () => mutex.waits };
  },
  atomic: ({ counts }) => ({
    record: (line) => { Atomics.add(counts, parse(line), 1); },
    finish: nothing,
  }),
  // 스레드마다 자기 칸에만 더하고, 읽는 쪽이 합친다.
  own: (shared, { id }) => {
    const mine = shared.own.subarray(id * PRODUCTS, (id + 1) * PRODUCTS);
    return { record: (line) => { mine[parse(line)] += 1; }, finish: nothing };
  },
  // 해석만 하고 번호를 모아 보내면, 받는 스레드 하나가 더한다.
  owner: (shared, { send }) => collect(send),
};

export const sum = (cells) => cells.reduce((a, b) => a + b, 0);
