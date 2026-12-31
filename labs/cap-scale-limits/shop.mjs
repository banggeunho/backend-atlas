// 요청 하나가 자원마다 쓰는 시간(ms). 서버는 CPU 2개, DB는 CPU 8개, 순번 표는 한 번에 하나만 고친다.
import { exponential, percentile, seeded } from '../cap-common/random.mjs';
import { run } from '../cap-common/queue.mjs';

export const DEMAND = { app: 20, db: 8, counter: 1.25 };
export const COUNTS = (servers) => ({ app: servers * 2, db: 8, counter: 1 });

// 손님이 아주 많아 언제나 할 일이 있을 때의 처리량
export const saturated = (demand, counts) => {
  const random = seeded(9);
  // 처리량과 바쁜 정도를 같은 구간에서 센다. 처음 5초는 줄이 차는 때라 뺀다.
  const [from, until] = [5, 60];
  const used = Object.fromEntries(Object.keys(demand).map((name) => [name, 0]));
  const stages = Object.entries(demand).map(([name, ms]) => ({
    count: counts[name],
    work: (at) => {
      const seconds = exponential(random, ms / 1000);
      used[name] += Math.max(0, Math.min(at + seconds, until) - Math.max(at, from));
      return seconds;
    },
  }));
  const { done } = run(stages, { users: 400, think: () => exponential(random, 0.01), until });
  const during = done.filter((one) => one.end > from && one.end <= until);
  return {
    perSecond: during.length / (until - from),
    p50: percentile(during.map((one) => one.total * 1000), 50),
    busy: Object.fromEntries(Object.keys(demand).map((name) => [name, used[name] / (until - from) / counts[name]])),
  };
};
