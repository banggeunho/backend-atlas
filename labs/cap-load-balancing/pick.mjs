// 서버 10대에 요청을 나눈다. 고르는 법과 정보를 새로 받는 간격만 바꾼다.
import { arrivals, percentile, pickOne, seeded } from '../cap-common/random.mjs';

const SERVERS = 10;
const SECONDS = 600;
// 100건 가운데 95건은 10ms짜리 조회, 5건은 400ms짜리 내려받기. 평균 29.5ms
const SHORT = 0.01;
const LONG = 0.4;
export const MEAN_WORK = 0.0295;

// 모든 방법이 같은 요청을 받게, 온 때와 걸리는 시간을 먼저 정해 둔다
const requestsFor = (busy) => {
  const random = seeded(21);
  const times = arrivals(random, SERVERS * busy / MEAN_WORK, SECONDS);
  return times.map((at) => ({ at, work: random() < 0.05 ? LONG : SHORT }));
};

// 서버마다 한 번에 하나씩 온 차례로 처리한다
export const share = (choose, { busy = 0.7, stale = 0 } = {}) => {
  const random = seeded(7);
  const free = Array(SERVERS).fill(0); // 서버가 쌓인 일을 다 끝내는 때
  const ends = Array.from({ length: SERVERS }, () => []);
  const received = Array(SERVERS).fill(0);
  let seen = Array(SERVERS).fill(0);
  let seenAt = -Infinity;
  const inside = (at) => ends.map((list) => { while (list.length && list[0] <= at) list.shift(); return list.length; });
  const done = requestsFor(busy).map(({ at, work }, turn) => {
    if (at - seenAt >= stale) { seen = inside(at); seenAt = at; }
    const server = choose(seen, { turn, pick: (count) => pickOne(random, count) });
    received[server] += 1;
    free[server] = Math.max(free[server], at) + work;
    ends[server].push(free[server]);
    return { work, took: (free[server] - at) * 1000 };
  });
  const views = done.filter(({ work }) => work === SHORT).map(({ took }) => took);
  const all = done.map(({ took }) => took);
  return {
    p50: percentile(views, 50), p99: percentile(views, 99), received,
    longs: done.length - views.length, mean: all.reduce((a, b) => a + b, 0) / all.length,
  };
};
export const roundRobin = (inside, { turn }) => turn % inside.length;
export const anyOne = (inside, { pick }) => pick(inside.length);
