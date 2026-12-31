// 원고의 코드, 결과 표, 그림을 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/10-local-invalidation');
let lab;
const scene = (...args) => lab.run('redis-local-invalidation/scenes.mjs', ...args);
const won = (price) => price.toLocaleString('en');
const experiments = book.chapter.sections.flatMap((s) => s.blocks).filter((b) => b.experiment).map((b) => b.experiment);
const headerOf = (index) => experiments[index].output.split('\n')[0].split('\t');

before(async () => { lab = await startLab({ name: 'node-redis-local-invalidation', product: process.env.LAB_PRODUCT, lifetime: 600 }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('네 방법을 세 연결 상태에서 견준 결과가 표와 같다', async () => {
  const rows = [];
  for (const [label, method] of [['짧은 만료만', 'ttl'], ['Pub/Sub', 'pubsub'], ['Pub/Sub + 다시 붙으면 비우기', 'flush'], ['client-side caching', 'tracking']]) {
    const row = [label];
    for (const fault of ['none', 'cut', 'stall']) {
      const { held, soon, rest, later } = await scene('method', method, fault);
      assert.ok(held);
      assert.deepEqual(rest, method === 'ttl' ? [12_000, 12_000] : [10_000, 10_000]);
      // 앱 서버의 통신이 모두 멈췄으므로, 로컬이 만료된 뒤에는 원격의 응답을 기다린다.
      assert.equal(later, fault === 'stall' ? '기다림' : 10_000);
      row.push(won(soon));
    }
    rows.push(row);
  }
  assert.deepEqual(headerOf(0), ['방법', '정상', '끊겼다 다시 붙음', '통신만 멈춤']);
  assert.deepEqual(book.experimentRows(0), rows);
});

test('마지막 코드도 정상, 재연결, 멈춤에서 같은 결과다', async () => {
  const prices = [];
  for (const fault of ['none', 'cut', 'stall']) prices.push((await scene('method', 'marked', fault)).soon);
  assert.deepEqual(prices, [10_000, 10_000, 12_000]);
});

test('원고의 저장 코드는 알림을 보내고, 먼저 알리면 옛 값이 남는다', async () => {
  assert.deepEqual(await scene('writer'), { price: 10_000 });
  assert.deepEqual(await scene('publishFirst'), { local: 12_000, remote: 0 });
});

test('가져오는 도중의 알림: 표시가 없으면 옛 값이 남고, 있으면 저장하지 않는다', async () => {
  assert.deepEqual(await scene('inflight', 'flush'), { answered: 12_000, kept: true, next: 12_000 });
  assert.deepEqual(await scene('inflight', 'marked'), { answered: 12_000, kept: false, next: 10_000 });
});

test('구독이 끊긴 사이에 바뀌면, 표시까지 비워야 가져오던 옛 값이 남지 않는다', async () => {
  assert.deepEqual(await scene('inflightCut', 'true'), { next: 12_000 });
  assert.deepEqual(await scene('inflightCut', 'false'), { next: 10_000 });
});

test('멈춘 구독 연결은 설정이 끊고, 다시 붙으면 로컬을 비운다', async () => {
  assert.deepEqual(await scene('stalledSub'), { during: 12_000, error: 'SocketTimeoutError', after: 10_000 });
});

test('로컬에 두는 명령: 키의 값을 읽는 명령만 둘째부터 캐시 서버에 가지 않는다', async () => {
  assert.deepEqual(await scene('cachedReads'), { get: 1, mget: 1, hgetall: 1, ttl: 2, eval: 2 });
});

test('가져오기가 실패하면 표시를 지우고, 다음 조회는 저장한다', async () => {
  assert.deepEqual(await scene('failedLoad'), { failed: 'DB 오류', left: 0, price: 12_000, kept: true, loading: 0 });
});

test('살아 있는 키가 많으면 만료 시각이 지나도 옛 값이 나오고, 다른 연결이 읽으면 지워져 알림이 온다', async () => {
  assert.deepEqual(await scene('expiry', '100000'), { local: '12000', keys: 1, elsewhere: null, after: null });
  assert.deepEqual(await scene('expiry', '0'), { notified: true });
});

test('통신만 멈춘 연결을 설정마다 견준 결과가 표와 같다', async () => {
  const seen = await scene('stalls');
  const cell = ({ price }) => (price === 12_000 ? '옛 값' : '비움');
  const row = (label, name) => [label, cell(seen[name]), cell(seen[`${name}Busy`])];
  assert.deepEqual(headerOf(1), ['설정', '조용할 때', '바쁠 때']);
  assert.deepEqual(book.experimentRows(1), [row('기본값', 'default'), row('pingInterval', 'ping'), row('pingInterval + socketTimeout', 'timeout'), row('로컬 ttl', 'ttl')]);
  assert.deepEqual([seen.reconnect, seen.reconnectBusy].map(cell), ['비움', '옛 값']);
  assert.deepEqual([seen.ttl.price, seen.ttlBusy.price], ['기다림', '기다림']);
  assert.deepEqual([seen.timeout.open, seen.timeout.price], [false, 'The client is closed']);
  assert.deepEqual([seen.reconnect.open, seen.reconnect.back, seen.reconnectBusy.back], [true, 10_000, 10_000]);
  assert.deepEqual([seen.timeoutBusy.whenQuiet, seen.reconnectBusy.whenQuiet], ['SocketTimeoutError', 'SocketTimeoutError']);
});

test('추적 표의 한도를 넘으면 바뀌지 않은 키도 버리라고 알린다', async () => {
  const { usual, tracked } = await scene('tableLimit');
  assert.equal(usual, 1_000_000);
  assert.ok(tracked <= 10);
  assert.match(book.text, /기본 100만 키/);
});

test('sendCommand로 보낸 읽기는 로컬을 거치지 않는다', async () => {
  assert.deepEqual(await scene('bypass'), { get: 1, sendCommand: 3 });
});

test('알림을 받는 연결의 수: 멈춘 연결도 세고, 끊긴 연결은 뺀다', async () => {
  const both = (n) => ({ subscribed: n, tracking: n });
  assert.deepEqual(await scene('counts'), { apps: 6, normal: both(3), stalled: both(3), cut: both(2) });
  const [numsub, clients, stats] = book.codeOf('알림을 받는 연결 세기').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => lab.cli(line.split(' ')));
  assert.match(numsub, /^invalidate\s+0$/);
  assert.match(clients, /^tracking_clients:0/m);
  assert.match(stats, /^tracking_total_keys:\d+/m);
});

test('ioredis: 기본값은 알림을 조용히 버리고, RESP2와 연결 둘이면 받는다', async () => {
  const { alone, resp3, resp2 } = await scene('ioredis');
  assert.deepEqual(alone, { hello: 'OK', heard: [] });
  assert.deepEqual(resp3, { heard: [], errors: [] });
  assert.ok(resp2.heard.includes('product:42'));
});

test('명령과 알림을 하나씩 무작위로 섞는다', { timeout: 400_000 }, async () => {
  const seen = {};
  const add = (sum, next) => Object.fromEntries(Object.keys(next).map((key) => [key, (sum?.[key] ?? 0) + next[key]]));
  const ROUNDS = 500;
  for (const [name, times] of [['plain', 2], ['early', 2], ['marked', 8], ['tracking', 8]]) {
    for (let seed = 1; seed <= times; seed += 1) seen[name] = add(seen[name], await scene('shuffle', name, ROUNDS, seed));
  }
  console.log('무작위로 섞은 결과', JSON.stringify(seen));
  assert.ok(seen.plain.local > 0 && seen.early.local > 0);
  assert.deepEqual([seen.marked.local, seen.marked.remote, seen.tracking.local, seen.tracking.remote], [0, 0, 0, 0]);
  assert.ok(seen.marked.kept > 0 && seen.tracking.kept > 0);
});
