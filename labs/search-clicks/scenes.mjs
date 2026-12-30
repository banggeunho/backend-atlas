// 자리마다 보는 비율이 다를 때, 누른 수로 정한 순위가 좋은 상품을 찾는지 계산한다.
import { seeded, mean } from '../cap-common/random.mjs';

const ITEMS = 30;
const SHOWN = 10;
const DAYS = 30;
const VIEWS = 1000;
const RUNS = 100;
// 첫 자리는 모두 보고, 열째 자리는 열에 한 명쯤 본다
export const seen = (place) => 1 / (place + 1);
const clicksOf = (random, tries, chance) => {
  // 큰 수의 이항분포를 정규분포로 어림한다
  const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Math.max(0, Math.round(tries * chance + normal * Math.sqrt(tries * chance * (1 - chance))));
};
const shuffled = (random, list) => list.map((id) => ({ id, key: random() })).sort((a, b) => a.key - b.key).map(({ id }) => id);

const PRIOR = { clicks: 5, looks: 50 };
const SCORES = {
  count: ({ clicks }) => clicks,
  corrected: ({ clicks, looks }) => (clicks + PRIOR.clicks) / (looks + PRIOR.looks),
};
// 0번은 가장 마음에 드는 상품이지만 맨 아래에서 시작하는 새 상품이다
const live = (random, { score, mix }) => {
  const appeal = [0.4, ...Array.from({ length: ITEMS - 1 }, () => 0.02 + random() * 0.28)];
  const stats = appeal.map(() => ({ clicks: 0, looks: 0 }));
  let order = [...shuffled(random, appeal.map((_, id) => id).slice(1)), 0];
  const show = (id, place, views) => {
    const looks = views * seen(place);
    stats[id].looks += looks;
    stats[id].clicks += clicksOf(random, looks, appeal[id]);
  };
  for (let day = 0; day < DAYS; day += 1) {
    const top = order.slice(0, SHOWN);
    // 섞을 때는 열 번에 한 번, 아래쪽 자리 하나에 밀려난 상품을 보인다
    top.forEach((id, place) => show(id, place, mix && place === 4 ? VIEWS * 0.9 : VIEWS));
    if (mix) show(order[SHOWN + Math.floor(random() * (ITEMS - SHOWN))], 4, VIEWS * 0.1);
    const value = stats.map(SCORES[score]);
    order = [...order].sort((a, b) => value[b] - value[a]);
  }
  const best = appeal.map((value, id) => ({ id, value })).sort((a, b) => b.value - a.value).slice(0, 5).map(({ id }) => id);
  return { hit: order.slice(0, 5).filter((id) => best.includes(id)).length, fresh: order.indexOf(0) + 1 };
};
export const T1 = async () => [1, 2, 3, 5, 10].map((place) => [`${place}번째`, `${Math.round(seen(place - 1) * 100)}%`, `${(seen(place - 1) * 20).toFixed(1)}%`]);
export const T2 = async () => {
  const random = seeded(14);
  const row = (label, how) => {
    const runs = Array.from({ length: RUNS }, () => live(random, how));
    const fresh = runs.filter(({ fresh: place }) => place <= 5).length;
    return [label, `${mean(runs.map(({ hit }) => hit)).toFixed(1)}개`, `${Math.round((fresh / RUNS) * 100)}번`];
  };
  return [
    row('누른 수', { score: 'count' }),
    row('자리로 나눈 비율', { score: 'corrected' }),
    row('나누고, 조금 섞음', { score: 'corrected', mix: true }),
  ];
};
