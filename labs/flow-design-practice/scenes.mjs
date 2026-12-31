// 판매자 현황판의 처음 설계와 고친 설계에 같은 일을 겪게 하고, 원본에서 바로 센 답과 다른 묶음을 센다.
import { seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/14-design-practice');
const DAY = 1440;
const day = (minutes) => Math.floor(minutes / DAY) + 1;
const [COUNT, SELLERS] = [600, 20];
const create = () => {
  const random = seeded(17);
  return Array.from({ length: COUNT }, (_, id) => { const at = Math.floor(random() * (3 * DAY - 60)); return { id, version: 1, arrived: at, after: { seller: `s${Math.floor(random() * SELLERS)}`, at, amount: 1 + Math.floor(random() * 90) } }; }).sort((a, b) => a.arrived - b.arrived);
};
const same = (base) => ({ ...base.after });
const EVENTS = {
  '아무 일 없음': (list) => list,
  '금액과 판매자를 고침': (list) => [...list, ...list.slice(0, 10).map((one) => ({ ...one, version: 2, arrived: 3 * DAY - 1, after: { ...same(one), seller: 's1', amount: 5 } }))],
  '주문을 지움': (list) => [...list, ...list.slice(20, 30).map((one) => ({ ...one, version: 2, arrived: 3 * DAY - 1, after: null }))],
  '같은 변경이 두 번 옴': (list) => [...list, ...list.slice(40, 50)],
  '자정을 넘겨 도착': (list) => list.map((one) => (one.after.at % DAY > DAY - 30 ? { ...one, arrived: one.arrived + 40 } : one)),
  '새것 뒤에 옛것이 옴': (list) => [...list.slice(0, 60), { ...list[60], version: 2, after: { ...same(list[60]), amount: 1 } }, ...list.slice(60)],
  '다음 주에 다시 처리함': (list) => list.map((one) => ({ ...one, arrived: 9 * DAY })),
};
const truthOf = (changes) => {
  const last = new Map();
  for (const change of changes) if (!(last.get(change.id)?.version >= change.version)) last.set(change.id, change);
  return sum([...last.values()].flatMap(({ after }) => (after ? [after] : [])));
};
const sum = (rows) => { const totals = new Map(); for (const { seller, at, amount } of rows) { const key = `${seller} ${day(at)}`; totals.set(key, (totals.get(key) ?? 0) + amount); } return totals; };
const wrong = (got, truth) => [...new Set([...got.keys(), ...truth.keys()])].filter((key) => (got.get(key) ?? 0) !== (truth.get(key) ?? 0)).length;

export const T1 = async () => {
  const { addTotal } = await book.evaluate('처음 설계의 반영', { day }, ['addTotal']);
  const { applyLast } = await book.evaluate('고친 설계의 반영', { day }, ['applyLast']);
  return Object.entries(EVENTS).map(([name, happen]) => {
    const changes = happen(create());
    const truth = truthOf(changes);
    const totals = new Map();
    const state = { rows: new Map(), dirty: new Set() };
    for (const change of changes) { addTotal(totals, change); applyLast(state, change); }
    const kept = sum([...state.rows.values()].filter(({ seller }) => seller));
    const fixed = new Map([...state.dirty].map((key) => [key, kept.get(key) ?? 0]));
    return [name, `${wrong(totals, truth)}개`, `${wrong(fixed, truth)}개`];
  });
};
