// 두 나라의 손님이 같은 3만 개를 산다. 재고를 두는 방법을 바꾼다. 시각의 단위는 초다.
import { exponential, seeded } from '../cap-common/random.mjs';

const STOCK = 30_000;
const DEMAND = { kr: 48_000, jp: 9_000 }; // 반반일 줄 알았지만 한쪽에 몰렸다
const SPREAD = 60;
const other = { kr: 'jp', jp: 'kr' };
const customers = () => {
  const random = seeded(131);
  return Object.entries(DEMAND).flatMap(([from, count]) => Array.from({ length: count }, () => ({ from, at: exponential(random, SPREAD) })))
    .sort((a, b) => a.at - b.at);
};

// home: 'kr'면 모두 한국에 둔다. move(mine, theirs)는 상대에게서 가져올 수. cut이면 그동안 두 나라가 이어지지 않는다.
export const sale = ({ home, move = () => 0, cut = null }) => {
  const left = home ? { kr: STOCK, jp: 0 } : { kr: STOCK / 2, jp: STOCK / 2 };
  const seen = { crossed: 0, missed: 0 };
  const joined = (at) => !cut || at < cut[0] || at >= cut[1];
  const refill = (from, at) => {
    if (home) return;
    const amount = joined(at) ? move(left[from], left[other[from]]) : 0;
    if (!amount) return;
    seen.crossed += 1;
    left[from] += amount;
    left[other[from]] -= amount;
  };
  for (const { from, at } of customers()) {
    const place = home ?? from;
    if (place !== from) seen.crossed += Number(joined(at));
    refill(from, at);
    if (left[place] > 0 && (place === from || joined(at))) { left[place] -= 1; continue; }
    seen.missed += Number(left.kr + left.jp > 0);
  }
  return { unsold: left.kr + left.jp, ...seen };
};
