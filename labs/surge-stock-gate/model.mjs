// 재고 3만 개에 60만 번의 주문이 온다. DB는 하나씩 끝낸다. 시각의 단위는 초다.
import { exponential, percentile, seeded } from '../cap-common/random.mjs';

export const [STOCK, ORDERS] = [30_000, 600_000];
const [SPREAD, SELL, REFUSE, BROKEN] = [15, 1 / 400, 1 / 2000, 0.05];
const arrivals = (random) => Float64Array.from({ length: ORDERS }, () => exponential(random, SPREAD)).sort();

// gate: 문에 넣은 수. 없으면 모두 DB로 간다. giveBack: 실패한 주문의 자리를 문에 돌려준다.
export const sale = ({ gate = Infinity, giveBack = false } = {}) => {
  const random = seeded(91);
  const times = arrivals(random);
  const returned = []; // 자리가 문으로 돌아온 때. 앞에서부터 이른 순서다.
  let [left, next, free, stock, asked, sold] = [gate, 0, 0, STOCK, 0, 0];
  const refusedAfter = [];
  const atDb = (at) => {
    asked += 1;
    const works = random() >= BROKEN;
    const sells = works && stock > 0;
    free = Math.max(free, at) + (sells ? SELL : REFUSE);
    if (sells) { stock -= 1; sold += 1; return; }
    if (stock === 0) refusedAfter.push(free - at);
    if (giveBack && stock > 0) returned.push(free);
  };
  for (const at of times) {
    while (next < returned.length && returned[next] <= at) { left += 1; next += 1; }
    if (left <= 0) { refusedAfter.push(0); continue; }
    left -= 1;
    atDb(at);
  }
  return { asked, sold, wait: percentile(refusedAfter, 99), ends: free };
};

// 문의 수가 뒤로 돌아간다. at초에 lost초만큼의 차감을 잃거나, refill이면 처음 수로 다시 채운다.
export const rewind = ({ at = 0, lost = 0, refill = false } = {}) => {
  const times = arrivals(seeded(91));
  const passed = [];
  let [left, done] = [STOCK, at === 0];
  for (const now of times) {
    if (!done && now >= at) {
      left = refill ? STOCK : left + passed.filter((one) => one > at - lost).length;
      done = true;
    }
    if (left <= 0) continue;
    left -= 1;
    passed.push(now);
  }
  return { passed: passed.length, over: passed.length - STOCK, closes: passed.at(-1) };
};
