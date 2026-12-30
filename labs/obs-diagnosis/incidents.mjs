// 한 가지 값에서만 느려지는 장애를 여럿 만들고, 느린 요청에서 그 값을 짚어 내는지 본다.
import { pickOne, seeded } from '../collect-common/random.mjs';

// 칸마다 값이 고르게 퍼져 있지 않다. 많은 쪽은 느린 요청에도 많다.
export const KINDS = {
  route: { orders: 0.55, cart: 0.2, products: 0.15, mypage: 0.07, refund: 0.03 },
  app: { '4.2': 0.85, '4.1': 0.1, '4.3': 0.05 },
  order: { o1: 0.25, o2: 0.25, o3: 0.25, o4: 0.25 },
  coupon: { c1: 0.25, c2: 0.25, c3: 0.25, c4: 0.25 },
  size: { small: 0.9, middle: 0.08, large: 0.02 },
};
const draw = (random, shares) => {
  let left = random();
  return Object.entries(shares).find(([, share]) => (left -= share) < 0)?.[0] ?? Object.keys(shares)[0];
};
const CAUSES = Object.entries(KINDS).flatMap(([key, shares]) => Object.keys(shares).map((value) => ({ key, value })));

export const makeIncident = (random) => {
  const cause = CAUSES[pickOne(random, CAUSES.length)];
  const requests = Array.from({ length: 4000 }, () => {
    const one = Object.fromEntries(Object.entries(KINDS).map(([key, shares]) => [key, draw(random, shares)]));
    return { ...one, slow: random() < (one[cause.key] === cause.value ? 0.5 : 0.03) };
  });
  return { cause, slow: requests.filter(({ slow }) => slow), normal: requests.filter(({ slow }) => !slow) };
};

// 느린 요청에서 가장 많은 값
export const mostCommon = (slow) => Object.keys(KINDS).flatMap((key) => Object.entries(Object.groupBy(slow, (one) => one[key]))
  .map(([value, list]) => ({ key, value, count: list.length }))).toSorted((a, b) => b.count - a.count)[0];

export const score = (pick, count = 200) => {
  const random = seeded(8);
  const same = (a, b) => a?.key === b.key && a?.value === b.value;
  return Array.from({ length: count }, () => makeIncident(random)).filter(({ cause, slow, normal }) => same(pick(slow, normal), cause)).length;
};

// 신고 여섯 건의 진짜 까닭: 쿠폰 서버 넷 가운데 셋째 대. 10분 동안의 주문 화면 1,000건이다.
export const makeCase = () => {
  const random = seeded(21);
  const requests = Array.from({ length: 1000 }, () => {
    const one = Object.fromEntries(Object.entries(KINDS).map(([key, shares]) => [key, draw(random, shares)]));
    return { ...one, route: 'orders', slow: random() < (one.coupon === 'c3' ? 0.5 : 0.005) };
  });
  return { slow: requests.filter(({ slow }) => slow), normal: requests.filter(({ slow }) => !slow) };
};
