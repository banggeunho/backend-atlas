// 하루의 변경을 분 단위로 돌려, 받는 방법마다 끝에 틀린 상품을 판매처의 기록과 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { pickOne, seeded } from '../collect-common/random.mjs';

const book = openChapter('data-collection/01-source-choice');
const DAY = 24 * 60;
const [STOP, BACK] = [10 * 60, 12 * 60];
const PRODUCTS = 1000;

// 2분마다 한 상품의 값이 바뀌고, 그 가운데 스무 번에 한 번은 판매를 마쳤다는 표시로 바뀐다.
const changesOf = () => {
  const random = seeded(7);
  return Array.from({ length: DAY / 2 }, (_, i) => ({ at: i * 2, id: pickOne(random, PRODUCTS), value: i % 20 === 19 ? 'ended' : i + 1 }));
};
// 멈추기 직전 10분의 알림은 받았다고 답했지만 저장하지 못했다.
const deliveredAt = (change, resend) => {
  if (change.at >= STOP - 10 && change.at < STOP) return null;
  if (change.at < STOP || change.at >= BACK) return change.at;
  return resend ? BACK : null;
};
const eventsOf = ({ webhook, resend }) => changesOf().flatMap((change) => {
  const at = webhook ? deliveredAt(change, resend) : null;
  const happened = { ...change, side: 'theirs' };
  return at === null ? [happened] : [happened, { ...change, at, side: 'ours' }];
}).sort((a, b) => a.at - b.at);
// 두 쪽의 값이 어긋난 때부터 다시 같아진 때까지를 상품마다 잰다.
const play = (way) => {
  const start = () => new Map(Array.from({ length: PRODUCTS }, (_, id) => [id, 0]));
  const sides = { theirs: start(), ours: start() };
  const since = new Map();
  let slowest = 0;
  const settle = (id, now) => {
    if (sides.theirs.get(id) !== sides.ours.get(id)) return since.has(id) || since.set(id, now);
    if (since.has(id)) slowest = Math.max(slowest, now - since.get(id));
    return since.delete(id);
  };
  for (const { side, id, value, at } of eventsOf(way)) {
    sides[side].set(id, value);
    settle(id, at);
  }
  if (way.sweep) for (const [id, value] of sides.theirs) { sides.ours.set(id, value); settle(id, DAY); }
  return { wrong: since.size, slowest: since.size ? Infinity : slowest / 60 };
};
const words = ({ wrong, slowest }) => [`${wrong}개`, slowest === Infinity ? '하루가 끝나도 틀림' : `${Math.round(slowest)}시간`];

test('표: 웹훅만 받으면 멈춘 동안의 변경을 끝내 모른다', () => {
  const ways = [
    { webhook: true }, { webhook: true, resend: true }, { sweep: true }, { webhook: true, sweep: true }, { webhook: true, resend: true, sweep: true },
  ];
  assert.deepEqual(ways.map((way) => words(play(way))), book.experimentRows(0).map(([, ...rest]) => rest));
});

test('덜 온 파일은 어디서 끊겨도 전체로 읽지 않는다', async () => {
  const { readAll } = await evaluate(book.codeOf('파일이 끝까지 왔는지 보기'), {}, ['readAll']);
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const whole = [...rows, { end: true, count: 3 }].map((row) => JSON.stringify(row)).join('\n');
  assert.deepEqual(readAll(whole), rows);
  assert.deepEqual(readAll(`${whole}\n`), rows);
  for (let cut = 0; cut < whole.length; cut += 1) assert.equal(readAll(whole.slice(0, cut)), null);
  assert.equal(readAll(whole.replace('{"id":2}\n', '')), null);
  assert.equal(readAll(whole.replace('{"id":2}', '{"id":1}')), null);
  assert.equal(readAll(whole.replace('{"id":2}', '{"id":2')), null);
  assert.equal(readAll(whole.replace('{"id":2}', 'null')), null);
});
