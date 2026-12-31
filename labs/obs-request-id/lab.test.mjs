// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { all } from './requests.mjs';

const book = openChapter('observability/01-request-id');
const ID = '4bf92f3577b34da6a3ce929d0e0e4736';

test('표: 문맥은 섞이지 않고, 모아 둔 콜백은 감싸야 한다', async () => {
  const rows = (await all()).map((row) => row.map((n) => `${n}줄`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('원고의 로그 함수는 그 일의 번호를 찍는다', async () => {
  const lines = [];
  const { withTrace, log } = await book.evaluate('요청마다 문맥을 만들고 로그에 찍기', { AsyncLocalStorage, write: (line) => lines.push(JSON.parse(line)) }, ['withTrace', 'log']);
  const { keepContext } = await book.evaluate('모아 두는 콜백을 감싸기', { AsyncLocalStorage }, ['keepContext']);
  const later = [];
  await Promise.all(['a', 'b'].map((traceId) => withTrace({ traceId }, async () => {
    later.push(keepContext((n) => log('later', { n })));
    await new Promise((resolve) => { setImmediate(resolve); });
    log('done', { traceId: '덮어쓰지 못함' });
  })));
  later.forEach((callback) => callback(1));
  log('outside');
  assert.deepEqual(lines.map(({ event, traceId }) => [event, traceId]), [['done', 'a'], ['done', 'b'], ['later', 'a'], ['later', 'b'], ['outside', undefined]]);
  assert.equal(lines[2].n, 1);
});

test('run은 끝나면 돌아가고 enterWith는 남는다', async () => {
  const store = new AsyncLocalStorage();
  await store.run('outer', async () => {
    store.run('inner', () => {});
    assert.equal(store.getStore(), 'outer');
    store.enterWith('left');
    await null;
    assert.equal(store.getStore(), 'left');
  });
  const early = new Promise((resolve) => { setTimeout(() => resolve(store.getStore()), 5); });
  const late = store.run('late', () => new Promise((resolve) => { setTimeout(() => resolve(store.getStore()), 5); }));
  assert.deepEqual(await Promise.all([early, late]), [undefined, 'late']);
});

test('헤더를 읽고, 틀리거나 믿지 않는 것은 새로 시작한다', async () => {
  const { startTrace, headerFor } = await book.evaluate('받은 헤더 읽고 새 헤더 만들기', { randomBytes }, ['startTrace', 'headerFor']);
  const good = `00-${ID}-00f067aa0ba902b7-01`;
  assert.deepEqual(startTrace(good, true), { traceId: ID, parentId: '00f067aa0ba902b7', flags: '01' });
  const broken = [undefined, '', good.toUpperCase(), `${good}-x`, `00-${'0'.repeat(32)}-00f067aa0ba902b7-01`, `00-${ID}-${'0'.repeat(16)}-01`, `ff${good.slice(2)}`];
  assert.ok(broken.every((header) => startTrace(header, true).traceId !== ID && /^[0-9a-f]{32}$/.test(startTrace(header, true).traceId)));
  assert.notEqual(startTrace(good, false).traceId, ID);
  const [first, second] = [headerFor(startTrace(good, true)), headerFor(startTrace(good, true))];
  assert.equal(startTrace(first.traceparent, true).traceId, ID);
  assert.equal(startTrace(first.traceparent, true).parentId, first.spanId);
  assert.notEqual(first.spanId, second.spanId);
});
