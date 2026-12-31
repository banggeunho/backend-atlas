// 부분 취소에 버그 여섯을 심고 예, 만든 순서, 실패, 겹침 가운데 무엇이 찾는지 본다.
import assert from 'node:assert/strict';
import { seeded } from '../cap-common/random.mjs';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/15-design-practice');
const same = (x) => x;
const swap = (from, to) => (source) => { assert.ok(source.includes(from), from); return source.replace(from, to); };
export const load = async ({ rule = same, order = same } = {}) => {
  const { decide, rest } = await evaluate(rule(book.codeOf('줄을 취소하는 규칙')), {}, ['decide', 'rest']);
  const { cancelLines, cancelAll } = await evaluate(order(book.codeOf('순서를 맡은 코드')), { decide, rest }, ['cancelLines', 'cancelAll']);
  return { decide, cancelLines, cancelAll };
};
export const { correct } = await book.evaluate('언제나 지켜야 할 돈', {}, ['correct']).catch(() => ({}));

export const newOrder = () => ({
  id: 'A1', status: 'paid', shipping: 3000,
  lines: [[1, 10000, 1000], [2, 20000, 2000], [3, 5000, 500]].map(([id, price, cut]) => ({ id, price, cut, state: 'sold' })),
});
// 끝나야 적히는 트랜잭션, 끝날 때까지 다음 사람이 기다리는 락, 한 번 실패하는 환불 요청을 흉내 낸다.
export const fakeDb = ({ failOnce = false, order = newOrder() } = {}) => {
  let data = { order, refunds: [] };
  let turn = Promise.resolve();
  let failing = failOnce;
  const pause = () => new Promise((done) => { setImmediate(done); });
  const tx = async (work) => {
    const changes = [];
    let release = () => {};
    const read = async () => { await pause(); return structuredClone(data.order); };
    const table = {
      readOrder: read,
      lockOrder: async () => {
        const before = turn;
        turn = new Promise((done) => { release = done; });
        await before;
        return read();
      },
      save: async (_, plan) => { changes.push((d) => { d.order.status = plan.status; d.order.lines.filter((l) => plan.ids.includes(l.id)).forEach((l) => { l.state = 'canceled'; }); }); },
      queueRefund: async (key, amount) => {
        if (failing) { failing = false; throw new Error('DB가 잠깐 멈춤'); }
        changes.push((d) => d.refunds.push({ key, amount }));
      },
    };
    try {
      const result = await work(table);
      await pause();
      const next = structuredClone(data);
      changes.forEach((change) => change(next));
      data = next;
      return result;
    } finally { release(); }
  };
  return { tx, get order() { return data.order; }, get refunds() { return data.refunds; } };
};
export const fine = (db) => correct(db.order, db.refunds);

export const byExample = async (code) => {
  const one = fakeDb();
  await code.cancelLines('A1', () => [1], one);
  const shipped = fakeDb({ order: { ...newOrder(), status: 'shipping' } });
  const no = await code.cancelLines('A1', () => [1], shipped);
  const all = fakeDb();
  await code.cancelAll('A1', all);
  return one.refunds[0]?.amount === 9000 && !no.ok && shipped.refunds.length === 0 && all.refunds[0]?.amount === 34500 && all.order.status === 'canceled';
};
export const byOrder = async (code, count = 300, seed = 7) => {
  const random = seeded(seed);
  for (let i = 0; i < count; i += 1) {
    const db = fakeDb();
    for (let k = 0; k < 4; k += 1) {
      const ids = [1, 2, 3].filter(() => random() < 0.5);
      await (random() < 0.3 ? code.cancelAll('A1', db) : code.cancelLines('A1', () => ids, db));
      if (!fine(db)) return false;
    }
  }
  return true;
};
export const byFault = async (code) => {
  const db = fakeDb({ failOnce: true });
  await assert.rejects(code.cancelLines('A1', () => [1], db), /멈춤/);
  if (!fine(db)) return false;
  await code.cancelLines('A1', () => [1], db);
  return fine(db) && db.refunds.length === 1;
};
export const byOverlap = async (code) => {
  const db = fakeDb();
  await Promise.all([code.cancelLines('A1', () => [1, 2], db), code.cancelLines('A1', () => [2, 3], db)]);
  return fine(db);
};
export const CHECKS = [byExample, byOrder, byFault, byOverlap];
// 부분 취소를 모르던 때의 전체 취소
const OLD_ALL = `p.tx(async (t) => {
  const order = await t.lockOrder(id);
  if (order.status !== 'paid') return { ok: false };
  const paid = order.shipping + order.lines.reduce((sum, l) => sum + l.price - l.cut, 0);
  await t.save(id, { status: 'canceled', ids: order.lines.map((l) => l.id) });
  await t.queueRefund(id, paid);
  return { ok: true };
});`;
export const BUGS = [
  ['할인을 빼지 않음', { rule: swap('l.price - l.cut', 'l.price') }],
  ['취소한 줄을 또 취소', { rule: swap("(l) => l.state === 'sold');\nconst decide", '(l) => l);\nconst decide') }],
  ['마지막에 배송비를 빠뜨림', { rule: swap('left ? 0 : order.shipping', '0') }],
  ['전체 취소가 낸 돈을 모두 줌', { order: swap('cancelLines(id, rest, p);', OLD_ALL) }],
  ['저장과 환불을 따로 적음', { order: swap('  await t.save(id, plan);', '  await p.tx((u) => u.save(id, plan));') }],
  ['락 없이 읽음', { order: swap('t.lockOrder', 't.readOrder') }],
];
export async function runTests(title, scope) {
  const works = [];
  await book.evaluate(title, { assert, fakeDb, newOrder, correct, ...scope, test: (name, work) => works.push(work) }, []);
  for (const work of works) await work();
  return works.length;
}
export const T1 = async () => {
  const rows = [];
  for (const [name, change] of BUGS) {
    const code = await load(change);
    const marks = [];
    for (const check of CHECKS) marks.push(await check(code) ? '지나침' : '찾음');
    rows.push([name, ...marks]);
  }
  return rows;
};
