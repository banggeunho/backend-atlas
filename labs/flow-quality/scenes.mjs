// 어제의 주문 표를 다섯 가지로 망가뜨리고 검사마다 무엇을 찾는지, 줄 수의 기준을 바꾸면 헛알림이 얼마나 나는지 센다.
import { seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/12-quality');
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-20T01:00:00Z');
const orders = () => {
  const random = seeded(3);
  return Array.from({ length: 1_000 }, (_, id) => ({ id, seller: `s${Math.floor(random() * 40)}`, amount: 5_000 + Math.floor(random() * 90_000), at: NOW - HOUR - Math.floor(random() * 24) * HOUR }));
};
const FAULTS = {
  '고장 없음': (rows) => rows,
  '절반만 들어옴': (rows) => rows.slice(0, 500),
  '한 묶음이 두 번': (rows) => [...rows, ...rows.slice(0, 40)],
  '판매자가 빈 값': (rows) => rows.map((row, index) => (index % 5 ? row : { ...row, seller: null })),
  '일부 금액이 100배': (rows) => rows.map((row, index) => (index % 50 ? row : { ...row, amount: row.amount * 100 })),
  '그저께 것이 그대로': (rows) => rows.map((row) => ({ ...row, at: row.at - 24 * HOUR })),
};
export const T1 = async () => {
  const { inspect } = await book.evaluate('결과 표를 검사하기', {}, ['inspect']);
  const source = orders();
  const expected = { count: source.length, sum: source.reduce((total, { amount }) => total + amount, 0) };
  return Object.entries(FAULTS).map(([fault, damage]) => {
    const found = inspect(damage(source), expected, NOW);
    return [fault, '성공', found.join(', ') || '없음'];
  });
};

const WEEK = [1.0, 0.95, 0.95, 1.0, 1.15, 1.5, 1.4];
const BROKEN = { 20: 0.5, 33: 0.75, 47: 0.6 };
const history = () => {
  const random = seeded(12);
  return Array.from({ length: 56 }, (_, day) => Math.round(1_000 * WEEK[day % 7] * (0.95 + random() * 0.1) * (BROKEN[day] ?? 1)));
};
export const T2 = async () => {
  const { strange } = await book.evaluate('줄 수가 이상한지 보기', {}, ['strange']);
  const counts = history();
  const judge = (name, back, limit) => {
    const days = counts.map((_, day) => day).slice(7).filter((day) => strange(counts[day], counts[day - back], limit));
    const real = days.filter((day) => day in BROKEN).length;
    return [name, `3번 가운데 ${real}번`, `${days.length - real}번`];
  };
  return [judge('어제와 20% 넘게 다름', 1, 0.2), judge('어제와 45% 넘게 다름', 1, 0.45), judge('지난주 같은 요일과 20% 넘게 다름', 7, 0.2)];
};
