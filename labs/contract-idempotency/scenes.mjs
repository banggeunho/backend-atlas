// 원고의 처리기에 같은 키의 요청 다섯을 보내 답과 만들어진 주문을 센다. 저장소는 한 칸을 한 번에 잡는 표를 흉내 냈다.
import { createHash } from 'node:crypto';
import { openChapter } from '../kafka-common/manuscript.mjs';

const HOUR = 3_600_000;
export const memoryStore = (clock, keep = 24 * HOUR) => {
  const rows = new Map();
  return {
    rows,
    // 없거나 기간이 지났으면 잡고 null, 있으면 적힌 것을 준다. DB에서는 유일 제약이 이 일을 한다.
    claim: async (key, print) => {
      const old = rows.get(key);
      if (old && clock() - old.at < keep) return old;
      rows.set(key, { print, at: clock(), answer: null });
      return null;
    },
    finish: async (key, answer) => { rows.get(key).answer = answer; },
  };
};
const book = openChapter('api-contract/10-idempotency');
export const { print } = await book.evaluate('내용의 지문', { createHash }, ['print']).catch(() => ({}));
const { take } = await book.evaluate('네 가지 재요청에 답하기', { print }, ['take']).catch(() => ({}));

export function makeShop() {
  let now = 0;
  const orders = [];
  const gates = [];
  const store = memoryStore(() => now);
  const create = async (who, body) => {
    if (body.slow) await new Promise((resolve) => { gates.push(resolve); });
    orders.push(body.item);
    return { status: 201, body: { id: `o${orders.length}` } };
  };
  return { orders, store, open: () => gates.splice(0).forEach((go) => go()), later: (hours) => { now += hours * HOUR; }, send: (body, key = 'k1', who = 'kim') => take({ who, key, body }, store, create) };
}
const told = ({ status, body }) => `${status}, ${body.id ? `주문 ${body.id.slice(1)}` : body.code}`;
export async function T1() {
  const shop = makeShop();
  const rows = [];
  const add = (label, answer) => rows.push([label, told(answer), `${shop.orders.length}건`]);
  const first = shop.send({ item: '가방', slow: true });
  await new Promise(setImmediate);
  add('처리하는 도중에 또 옴', await shop.send({ item: '가방', slow: true }));
  shop.open();
  add('처음 요청의 답', await first);
  add('끝난 뒤 또 옴', await shop.send({ item: '가방', slow: true }));
  add('같은 키, 다른 상품', await shop.send({ item: '신발', slow: true }));
  shop.later(25);
  const late = shop.send({ item: '가방', slow: true });
  await new Promise(setImmediate);
  shop.open();
  add('25시간 뒤에 또 옴', await late);
  return rows;
}
// 같은 뜻의 몸 넷을 처음 것과 견준다.
export function T2() {
  const base = '{"item":"가방","count":1}';
  const raw = (text) => createHash('sha256').update(text).digest('hex');
  return [['칸의 순서가 바뀜', '{"count":1,"item":"가방"}'], ['빈칸이 들어감', '{ "item": "가방", "count": 1 }'], ['수량이 2가 됨', '{"item":"가방","count":2}']]
    .map(([label, text]) => [label, ...[raw(text) === raw(base), print(JSON.parse(text)) === print(JSON.parse(base))].map((same) => (same ? '같음' : '다름'))]);
}
