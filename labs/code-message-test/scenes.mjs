// 배송 소식을 받는 처리에 버그 일곱을 심고, 한 번 넣어 볼 때와 여러 모습으로 넣어 볼 때를 견준다.
import assert from 'node:assert/strict';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/13-message-test');
const of = (title, scope, names) => book.evaluate(title, scope, names).catch(() => ({}));

// 주문 하나와 알림 목록을 가진 가짜 DB. 던지면 되돌린다. failAt번째로 부른 일이 한 번 실패한다.
export const fakeDb = ({ failAt = 0, atomic = true } = {}) => {
  let data = { order: { id: 'A1', status: 'paid', version: 1 }, notices: [] };
  let calls = 0;
  const step = (work) => async (...args) => {
    calls += 1;
    if (calls === failAt) throw new Error('DB가 잠깐 멈춤');
    return work(...args);
  };
  const table = {
    find: step(() => ({ ...data.order })),
    save: step((order) => { data.order = order; }),
    notice: step((text) => { data.notices.push(text); }),
  };
  return {
    get order() { return data.order; },
    get notices() { return data.notices; },
    tx: async (work) => {
      const before = structuredClone(data);
      try { return await work(table); } catch (error) { if (atomic) data = before; throw error; }
    },
  };
};
export const letterBox = () => { const kept = []; return { kept, put: async (raw) => { kept.push(raw); } }; };
export const event = (version, status, more = {}) => JSON.stringify({ type: 'delivery', orderId: 'A1', version, status, ...more });

const handleCode = '한 소식을 주문에 적는다';
const receiveCode = '받은 글을 읽고 넘긴다';
const load = async (changeHandle = (x) => x, changeReceive = (x) => x) => {
  const { evaluate } = await import('../kafka-common/manuscript.mjs');
  const { handle } = await evaluate(changeHandle(book.codeOf(handleCode)), {}, ['handle']);
  const { receive } = await evaluate(changeReceive(book.codeOf(receiveCode)), { handle }, ['receive']);
  return receive;
};
export const { feed } = await of('같은 자리를 다시 주는 가짜 Kafka', {}, ['feed']);
const swap = (from, to) => (source) => { assert.ok(source.includes(from), from); return source.replace(from, to); };
export const good = () => load();
export const BUGS = [
  ['같은 번호도 새 소식으로 봄', () => load(swap('<= old.version', '< old.version'))],
  ['번호를 보지 않음', () => load(swap('e.version <= old.version', 'false'))],
  ['깨진 글에서 멈춤', () => load(undefined, swap('return null;', 'throw new Error();'))],
  ['모르는 종류에서 멈춤', () => load(undefined, swap("if (e.type !== 'delivery') return;", "if (e.type !== 'delivery') throw new Error();"))],
  ['빠진 칸을 확인하지 않음', () => load(undefined, swap('!isDelivery(e)', 'false'))],
  ['실패를 삼키고 넘어감', () => load(undefined, swap('await handle(e, db);', 'await handle(e, db).catch(() => {});'))],
  ['상태와 알림을 따로 적음', () => load(), { atomic: false }],
];
export const INPUTS = [
  ['한 번', {}, [event(2, 'shipping')], 'shipping', 1, 0],
  ['같은 것을 두 번', {}, [event(2, 'shipping'), event(2, 'shipping')], 'shipping', 1, 0],
  ['새것 뒤에 옛것', {}, [event(3, 'delivered'), event(2, 'shipping')], 'delivered', 1, 0],
  ['깨진 글', {}, ['{', event(2, 'shipping')], 'shipping', 1, 1],
  ['모르는 종류', {}, [JSON.stringify({ type: 'gift' }), event(2, 'shipping')], 'shipping', 1, 0],
  ['칸이 빠진 글', {}, [event(undefined, 'shipping'), event(2, 'shipping')], 'shipping', 1, 1],
  ['읽을 때 한 번 실패', { failAt: 1 }, [event(2, 'shipping')], 'shipping', 1, 0],
  ['적다가 한 번 실패', { failAt: 3 }, [event(2, 'shipping')], 'shipping', 1, 0],
];
export const passes = async (receive, [, faults, raws, status, notices, kept], extra = {}) => {
  const db = fakeDb({ ...faults, ...extra });
  const letters = letterBox();
  const read = await feed(receive(db, letters), raws);
  return read === raws.length && db.order.status === status && db.notices.length === notices && letters.kept.length === kept;
};
export const T1 = () => Promise.all(BUGS.map(async ([name, make, extra]) => {
  const receive = await make();
  const results = await Promise.all(INPUTS.map((input) => passes(receive, input, extra)));
  const caught = INPUTS.filter((_, i) => !results[i]).map(([label]) => label);
  return [name, results[0] ? '통과' : '실패', caught.join(', ') || '없음'];
}));
export async function runTests(title, scope) {
  const works = [];
  await book.evaluate(title, { assert, fakeDb, letterBox, feed, ...scope, test: (name, work) => works.push(work) }, []);
  for (const work of works) await work();
  return works.length;
}
