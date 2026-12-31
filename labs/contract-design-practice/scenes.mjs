// 앞 장의 코드를 이어 붙인 주문 API와, 값을 그냥 넘기는 처음 설계에 같은 고장 여섯을 넣는다.
import { createHash } from 'node:crypto';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { memoryStore } from '../contract-idempotency/scenes.mjs';

const from = async (slug, title, names, scope = {}) => openChapter(`api-contract/${slug}`).evaluate(title, scope, names);
const { discount, share } = await from('01-money', '할인하고 줄마다 나누기', ['discount', 'share']);
export const { money, add, show } = await from('02-currency', '통화와 함께 다니는 금액', ['money', 'add', 'show']);
export const { readMoment } = await from('03-time', '시간대가 있는 시각만 받기', ['readMoment']);
const { print } = await from('10-idempotency', '내용의 지문', ['print'], { createHash });
const { take, fail } = await from('10-idempotency', '네 가지 재요청에 답하기', ['take', 'fail'], { print });
const { view } = await from('13-design-practice', '밖으로 나가는 주문', ['view']).catch(() => ({}));
const { receive } = await from('13-design-practice', '주문 하나를 받는 길', ['receive'], { view }).catch(() => ({}));

const same = (a, b) => a.amount === b.amount && a.currency === b.currency;

export const read = (body) => {
  const { items, seen } = body;
  if (!Array.isArray(items) || !items.length || !items.every((x) => typeof x === 'string')) throw new Error('items');
  return { items, seen: money(seen?.amount, seen?.currency) };
};

export function makeShop({ prices = { bag: money(10000, 'KRW') }, rate = 0 } = {}) {
  const orders = [];
  const parts = {
    db: memoryStore(() => 0), read, take, fail, money, add, same, discount, share, rate,
    prices: async (items) => items.map((item) => prices[item]),
    newId: () => `0190a5a0-0000-7000-8000-${String(orders.length + 1).padStart(12, '0')}`,
    now: () => new Date('2026-12-30T15:00:00Z'),
    save: async (order) => { orders.push(order); },
  };
  let count = 0;
  const send = (body, key = `k${(count += 1)}`, who = 'kim') => receive({ who, key, body }, parts);
  return { orders, prices, parts, send };
}

// 처음 설계: 키도 없고 앱이 본 금액도 묻지 않는다.
const naiveShop = (prices) => {
  const orders = [];
  return { orders, send: async (items) => { orders.push(items); return prices[items[0]].amount; } };
};
const won = (n) => `${n.toLocaleString('en-US')}원`;
const bag = { items: ['bag'], seen: { amount: 10000, currency: 'KRW' } };

export async function T1() {
  const rows = [];
  const old = naiveShop({ bag: money(10000, 'KRW') });
  await old.send(['bag']); await old.send(['bag']);
  const shop = makeShop();
  await shop.send(bag, 'same'); await shop.send(bag, 'same');
  rows.push(['같은 요청이 두 번 옴', `주문 ${old.orders.length}건`, `주문 ${shop.orders.length}건`]);

  const up = { bag: money(12000, 'KRW') };
  const told = await makeShop({ prices: up }).send(bag);
  rows.push(['보는 사이 값이 오름', `${won(await naiveShop(up).send(['bag']))}을 청구`, `${told.status}, 새 금액 ${won(told.body.paid.amount)}`]);

  rows.push(['1,000엔을 보여 줌', `${(1000 / 100).toFixed(2)} JPY`, show(money(1000, 'JPY'))]);

  const each = [3335, 3335, 3335];
  const cut = makeShop({ prices: { cup: money(3335, 'KRW') }, rate: 1000 });
  await cut.send({ items: ['cup', 'cup', 'cup'], seen: { amount: 9005, currency: 'KRW' } });
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const all = sum(each) - cut.orders[0].paid.amount;
  rows.push([`할인 ${won(all)}을 셋으로 나눔`, `합이 ${won(sum(each.map((p) => Math.round(p / 10))))}`, `합이 ${won(sum(cut.orders[0].cuts))}`]);

  const big = '9007199254740993';
  const seen = (text) => String(JSON.parse(text).id).slice(-3);
  rows.push(['큰 번호를 앱이 읽음', `끝이 ${seen(`{"id":${big}}`)}`, `끝이 ${seen(`{"id":"${big}"}`)}`]);

  const text = '2026-12-31T00:00:00';
  const seoul = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' });
  let answer = '받음';
  try { readMoment(text); } catch { answer = '400으로 거절'; }
  rows.push(['시간대 없는 0시로 조회', `서울 ${seoul.format(new Date(`${text}Z`))}부터`, answer]);
  return rows;
}
