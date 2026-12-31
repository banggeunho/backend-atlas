// 가짜 모델로 두 표를 다시 재고, 원고의 코드를 정상·끊김·떠남에서 돌린다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { callModel, events, fakeModel } from '../llm-common/fake-model.mjs';
import { serve, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/03-streaming');
const near = (told, got, gap) => assert.ok(Math.abs(parseFloat(told) - parseFloat(got)) <= gap, `${told} / ${got}`);

test('표: 첫 글자와 마지막 글자', async () => {
  const told = book.experimentRows(0);
  const got = await T1();
  told.forEach((row, i) => { assert.equal(row[0], got[i][0]); near(row[1], got[i][1], 0.6); near(row[2], got[i][2], 0.6); });
});

test('표: 손님이 떠난 뒤 만든 조각', async () => {
  const told = book.experimentRows(1);
  const got = await T2();
  told.forEach((row, i) => { assert.equal(row[1], got[i][1]); near(row[2], got[i][2], 5); });
});

async function relayed(options, read, keep = async () => {}) {
  const { relay } = await book.evaluate('넘기고, 떠나면 끊기', { AbortController, once }, ['relay']);
  const model = await fakeModel(options);
  const saved = [];
  const app = await serve((req, res) => relay(res, (signal) => callModel(model.url, signal), async (one) => { saved.push(one); await keep(); }));
  const seen = await read(app.url);
  await sleep(200);
  app.close();
  await model.close();
  return { seen, saved, made: model.made[0] };
}
const readAll = async (url) => { const all = []; for await (const event of events((await fetch(url)).body)) all.push(event); return all; };

test('원고의 코드: 다 오면 끝 표시를 보내고 저장한다', async () => {
  const { seen, saved } = await relayed({ first: 5, each: 1, count: 10 }, readAll);
  assert.equal(seen.length, 11);
  assert.deepEqual(seen.at(-1), { stop: 'end' });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].end, 'end');
});

test('원고의 코드: 모델이 끊기면 끊겼다고 알린다', async () => {
  const { seen, saved } = await relayed({ first: 5, each: 5, count: 10, stopAt: 4 }, readAll);
  assert.deepEqual(seen.at(-1), { stop: 'cut' });
  assert.equal(saved[0].end, 'cut');
});

test('원고의 코드: 손님이 떠나면 모델도 멈춘다', async () => {
  const { made, saved } = await relayed({ first: 5, each: 10, count: 100 }, async (url) => {
    const gone = new AbortController();
    const reply = await fetch(url, { signal: gone.signal });
    let seen = 0;
    for await (const event of events(reply.body)) { seen += 1; if (seen === 5) break; }
    gone.abort();
  });
  assert.ok(made < 20, String(made));
  assert.equal(saved[0].end, 'cut');
});

test('원고의 코드: 문장마다 확인하고, 나쁜 문장부터는 내보내지 않는다', async () => {
  const { checked } = await book.evaluate('문장마다 확인하고 보내기', { Error }, ['checked']);
  const run = async (pieces, ok) => {
    const out = [];
    try { for await (const one of checked(pieces, ok)) out.push(one); } catch (error) { out.push(error.message); }
    return out;
  };
  const pieces = ['7일 안에 ', '됩니다. 배송비', '는 3,000원입니', '다. 감사합니', '다'];
  assert.deepEqual(await run(pieces, () => true), ['7일 안에 됩니다.', ' 배송비는 3,000원입니다.', ' 감사합니다']);
  assert.deepEqual(await run(pieces, (text) => !text.includes('3,000원')), ['7일 안에 됩니다.', '막음']);
  assert.deepEqual(await run(pieces, async () => false), ['막음']);
});

test('원고의 코드: 저장하지 못하면 다 왔다고 하지 않는다', async () => {
  const { seen } = await relayed({ first: 5, each: 1, count: 3 }, readAll, async () => { throw Error('저장 실패'); });
  assert.deepEqual(seen.at(-1), { stop: 'unsaved' });
});

test('원고의 코드: 브라우저가 알아보는 형식이고, 느린 손님을 기다린다', async () => {
  const { seen } = await relayed({ first: 5, each: 1, count: 3 }, async (url) => (await fetch(url)).headers.get('content-type'));
  assert.equal(seen, 'text/event-stream');
  const { relay } = await book.evaluate('넘기고, 떠나면 끊기', { AbortController, once }, ['relay']);
  const { EventEmitter } = await import('node:events');
  let read = 0;
  const res = Object.assign(new EventEmitter(), { setHeader() {}, write: () => false, end() {} });
  const work = relay(res, async function* () { for (;;) { read += 1; if (read > 3) return; yield { text: '가' }; } }, async () => {});
  await sleep(20);
  assert.equal(read, 1);
  for (let i = 0; i < 3; i += 1) { res.emit('drain'); await sleep(5); }
  await work;
  assert.equal(read, 4);
});
