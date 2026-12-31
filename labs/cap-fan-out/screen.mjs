// 화면 하나가 하위 서버 여러 곳을 함께 부르고 모두 기다린다.
import { percentile, seeded } from '../cap-common/random.mjs';

const SCREENS = 100_000;
export const SLOW = 1000;
// 100번에 한 번은 1초, 나머지는 5~15ms
const answer = (random) => (random() < 0.01 ? SLOW : 5 + 10 * random());

const summary = (times) => ({
  slow: times.filter((ms) => ms >= SLOW).length / times.length,
  p50: percentile(times, 50),
  p99: percentile(times, 99),
});

export const independent = (calls) => {
  const random = seeded(7);
  return summary(Array.from({ length: SCREENS }, () =>
    Math.max(...Array.from({ length: calls }, () => answer(random)))));
};

// 느린 때가 겹친다. 1%의 시간 동안 모든 서버가 함께 느리다
export const together = (calls) => {
  const random = seeded(7);
  return summary(Array.from({ length: SCREENS }, () => (random() < 0.01
    ? SLOW : Math.max(...Array.from({ length: calls }, () => 5 + 10 * random())))));
};

// 20ms까지 답이 없으면 다른 서버에 한 번 더 묻고 먼저 온 답을 쓴다
export const hedged = (calls, { shared = false } = {}) => {
  const random = seeded(7);
  let extra = 0;
  const one = (bad) => {
    const first = bad ? SLOW : shared ? 5 + 10 * random() : answer(random);
    if (first <= 20) return first;
    extra += 1;
    return Math.min(first, 20 + (bad ? SLOW : answer(random)));
  };
  const times = Array.from({ length: SCREENS }, () => {
    const bad = shared && random() < 0.01;
    return Math.max(...Array.from({ length: calls }, () => one(bad)));
  });
  return { ...summary(times), extra: extra / (SCREENS * calls) };
};
