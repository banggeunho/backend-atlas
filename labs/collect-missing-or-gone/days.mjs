// 판매처가 빈 답을 주는 날과 연결되지 않는 날을 섞어, 규칙마다 잘못 막은 주문과 잘못 판 주문을 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const [COUNT, DAYS, ORDERS] = [1000, 30, 20];
const answerAt = (day, item) => {
  if (day === 10) return { status: 200, item: {} };
  if (day >= 15 && day < 20) return null;
  return { status: 200, item: { id: item.id, soldOut: item.soldOut, price: item.price } };
};
const keepFor = (hours) => ({ seen, verdict, hour }) => (verdict === 'unseen' ? { ...seen, on: seen.on && hour - seen.at < hours } : null);
export const RULES = {
  soldOut: ({ seen, verdict }) => (verdict === 'unseen' ? { ...seen, on: false } : null),
  keep: ({ seen, verdict }) => (verdict === 'unseen' ? seen : null),
  day: keepFor(24),
  threeDays: keepFor(72),
};
export const play = (rule, verdictOf) => {
  const random = seeded(11);
  const items = Array.from({ length: COUNT }, (_, id) => ({ id, price: 20_000, soldOut: false }));
  const known = items.map(() => ({ on: true, price: 20_000, at: 0 }));
  const [counts, hours] = [{ blocked: 0, wrong: 0 }, DAYS * 24];
  for (let hour = 0; hour < hours; hour += 1) {
    for (const item of items) {
      if (random() < 0.05 / 24) item.price += 1000;
      if (random() < 0.03 / 24) item.soldOut = !item.soldOut;
    }
    for (const item of items) {
      const answer = answerAt(Math.floor(hour / 24), item);
      const verdict = verdictOf(answer, item.id);
      known[item.id] = RULES[rule]({ seen: known[item.id], verdict, hour }) ?? { on: verdict === 'selling', price: answer.item.price, at: hour };
    }
    for (let i = 0; i < ORDERS; i += 1) {
      const id = pickOne(random, COUNT);
      const [real, seen] = [items[id], known[id]];
      if (!seen.on && !real.soldOut) counts.blocked += 1;
      if (seen.on && (real.soldOut || real.price !== seen.price)) counts.wrong += 1;
    }
  }
  return counts;
};
