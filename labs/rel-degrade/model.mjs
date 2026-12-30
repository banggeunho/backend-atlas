// 재고 서버가 10분 동안 답하지 않을 때 주문을 어떻게 받을지 견주는 모형.
import { arrivals, seeded } from '../cap-common/random.mjs';

const PRODUCTS = 2_000;
const RATE = 5;
const MINUTES = 10;

// 잘 팔리는 상품일수록 앞에 있다. 재고는 0개부터 수백 개까지 고르지 않게 놓는다.
const shop = (random) => Array.from({ length: PRODUCTS }, () => Math.floor(300 * random() ** 3));
const choose = (random) => Math.floor(PRODUCTS * random() ** 2);

// decide(seen, want, now)가 'take'면 받는다. seen은 고장 직전에 본 재고다.
export const outage = (decide) => {
  const random = seeded(51);
  const seen = shop(random);
  const left = [...seen];
  const count = { asked: 0, taken: 0, cancelled: 0 };
  for (const at of arrivals(random, RATE, MINUTES * 60)) {
    const item = choose(random);
    count.asked += 1;
    if (decide({ count: seen[item], at: 0 }, 1, at * 1000) !== 'take') continue;
    count.taken += 1;
    left[item] -= 1;
    if (left[item] < 0) count.cancelled += 1;
  }
  return count;
};

// 여섯 곳을 부르는 화면. 저마다 200번에 한 번 실패하고, dead에 든 곳은 늘 실패한다.
const PLACES = ['상품', '가격', '재고', '추천', '후기', '배송 예정일'];
export const openRate = async (openPage, need, dead = [], views = 100_000) => {
  const random = seeded(8);
  const load = (name) => async () => {
    const failed = random() < 0.005 || dead.includes(name);
    if (failed) throw new Error(name);
    return name;
  };
  const parts = PLACES.map((name) => ({ name, need: need.includes(name), load: load(name) }));
  let opened = 0;
  for (let i = 0; i < views; i += 1) opened += await openPage(parts).then(() => 1, () => 0);
  return opened / views;
};
export const ALL = PLACES;
