// 처리기 하나가 1초에 100건을 끝낼 수 있다(평균 10ms). 사용률과 들쭉날쭉함을 바꾼다.
import { exponential, mean, percentile, seeded } from '../cap-common/random.mjs';
import { serve } from '../cap-common/queue.mjs';

const WORK = 0.01;
const COUNT = 1_000_000;
const works = {
  same: () => WORK,
  random: (random) => exponential(random, WORK),
  // 열에 하나가 나머지의 21배쯤 걸린다. 평균은 똑같이 10ms
  heavy: (random) => (random() < 0.1 ? 0.07 : 0.03 / 9),
};
const gaps = { same: (_, mean) => mean, random: exponential };

export const line = (busy, { arrive = 'random', work = 'random', servers = 1, count = COUNT } = {}) => {
  const random = seeded(3);
  const gap = WORK / servers / busy;
  let at = 0;
  const jobs = Array.from({ length: count }, () => {
    at += gaps[arrive](random, gap);
    return { arrive: at, work: works[work](random) };
  });
  const waits = serve(jobs, servers).map((one) => one.wait * 1000);
  return { mean: mean(waits), p99: percentile(waits, 99) };
};
