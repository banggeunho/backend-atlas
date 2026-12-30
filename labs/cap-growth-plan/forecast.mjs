// 달마다 8%씩 느는 서비스의 기록에서 한도에 닿는 달을 어림한다. 달마다 들쭉날쭉함이 있다.
import { percentile, seeded } from '../cap-common/random.mjs';

export const history = (random, { months, growth = 0.08, noise = 0.1, now = 40 }) =>
  Array.from({ length: months }, (_, i) => now * (1 + growth) ** (i - months + 1) * (1 + noise * (2 * random() - 1)));

// 같은 서비스의 기록을 5천 번 만들어, 어림한 달이 얼마나 흩어지는지 본다
export const guesses = (monthsLeft, months, { line = 70, ...rest } = {}) => {
  const random = seeded(31);
  const all = Array.from({ length: 5000 }, () => monthsLeft(history(random, { months, ...rest }), line));
  return [10, 50, 90].map((p) => percentile(all, p));
};
