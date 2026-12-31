// 원고의 코드, 결과 표, 그림을 읽어 견준다. LAB_PRODUCT=redis로 다른 제품을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { clusterSettings } from '../redis-common/cluster.mjs';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';
import { diagnose } from './diagnose.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/17-hot-keys');
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const near = (value, expected, ratio) => assert.ok(Math.abs(value - expected) <= expected * ratio, `${value}이 ${expected}에서 ${ratio * 100}% 넘게 벗어남`);
const countOf = (text) => Number(text.replace(/[,건]/g, ''));
const numberOf = (text) => { const [, tens, ones] = text.match(/^(?:(\d+)만)?\s?(?:(\d+)천)?$/); return Number(tens ?? 0) * 10_000 + Number(ones ?? 0) * 1000; };
const HOT = 'product:42';

// 서버 여섯 대를 한 번만 띄우고, 장면마다 클러스터를 새로 만든다.
let lab;
const scene = (...args) => lab.run('redis-hot-key/scenes.mjs', ...args);
before(async () => { lab = await startLab({ name: 'node-redis-hot-key', product, servers: 6, memory: 56, appMemory: 160, lifetime: 600, settings: clusterSettings(product, { maxmemory: 0 }) }); });
const closeCluster = () => {
  if (!lab) return;
  const closing = lab;
  lab = undefined;
  try {
    console.log('서버 1의 최대 메모리(MiB)', closing.memoryPeakMiB(1));
    assert.deepEqual(closing.oomKilled(), []);
  } finally {
    closing.stop();
  }
};
after(closeCluster);

test('계산: 핫키의 몫은 그대로이고 나머지만 샤드 수로 나뉜다', () => {
  const [ALL, SHARE, LIMIT] = [120_000, 0.5, 50_000];
  const busiest = (shards) => ALL * SHARE + (ALL * (1 - SHARE)) / shards;
  const { rows } = book.figureOf('몇 대로 늘리면 한도 아래로 내려갈까?');
  assert.deepEqual(rows.map(({ value }) => value), [busiest(3), busiest(6), busiest(12), ALL * SHARE, LIMIT]);
  rows.forEach(({ value, display }) => assert.equal(numberOf(display), value));
  assert.equal(book.chapter.predict.options.find(({ correct }) => correct).text, '절반이 넘는다');
  assertSays(`${Math.round((busiest(12) / ALL) * 100)}%쯤입니다`);
  const [three, six] = book.chapter.animation.states;
  assert.deepEqual([three, six].map(({ nodes }) => numberOf(nodes.busy.label)), [busiest(3), busiest(6)]);
});

test('실험: 읽기 핫키의 대책마다 가장 바쁜 서버와 모두 더한 조회', async () => {
  const ways = [['plain', 3], ['plain', 6], ['replicas'], ['copies'], ['local']];
  const rows = book.experimentRows(1);
  assert.deepEqual(rows.map(([label]) => label), ['샤드 3대', '샤드 6대', '샤드 3대, 레플리카 읽기', '샤드 6대, 복사본', '샤드 6대, 로컬 1초']);
  const seen = [];
  for (const way of ways) seen.push(await scene('reads', ...way));
  rows.forEach(([, busiest, total], i) => {
    near(seen[i].busiest, countOf(busiest), 0.05);
    near(seen[i].total, countOf(total), 0.01);
  });
  const [three, six, replicas, copies, local] = seen;
  assert.equal(Math.round(three.busiest / 100) - Math.round(six.busiest / 100), 17);
  assertSays('두 배로 늘려도 1,700건만 줄었습니다');
  // 프라이머리와 레플리카가 정확히 반씩 받는다. 나머지 네 서버는 다른 상품만 받는다.
  assert.equal(replicas.calls.filter((calls) => calls === replicas.busiest).length, 2);
  assert.equal(new Set(copies.names).size, 6);
  assert.deepEqual([copies.left, copies.same, copies.tagged], [0, true, '샤드마다 나눌 수 없음']);
  // 앱 서버 20대가 1초에 한 번쯤
  assert.ok(local.perSecond > 18 && local.perSecond <= 22, `${local.perSecond}`);
  assertSays('스무 대면 초당 20건쯤');
});

test('쓰기: 쪼개면 네 서버로 나뉘고 합은 그대로다. 재고는 한 조각이 먼저 떨어진다', async () => {
  const one = await scene('counter', 'one');
  const split = await scene('counter', 'split');
  assert.deepEqual([one.writes.filter(Boolean), one.sum], [[10_000], 10_000]);
  const busy = split.writes.filter(Boolean);
  assert.equal(busy.length, 4);
  busy.forEach((writes) => near(writes, 2500, 0.1));
  assert.deepEqual([split.sum, split.none], [10_000, 0]);
  assertSays('네 서버가 2,500번쯤씩 받고 합은 그대로 1만입니다');
  assert.deepEqual(await scene('stock'), { rejected: 1, left: 15 });
  assertSays('**15개가 남았는데도**');
});

test('진단: 서버마다 늘어난 양과 1%의 표본으로 원인이 갈린다', async () => {
  const expected = { hotRead: '읽기 핫키', hotWrite: '쓰기 핫키', mixedWrite: '쓰기 핫키', bothWays: '읽기와 쓰기 핫키', wideTag: '여러 키가 한 샤드에 모임(16장)', bigReply: '큰 응답(7장)', even: '한 대만 바쁘지 않음' };
  for (const [cause, answer] of Object.entries(expected)) assert.equal(diagnose(await scene('cause', cause)), answer, cause);
});

test('HOTKEYS와 --hotkeys', async (t) => {
  closeCluster(); // 두 실습을 함께 띄우면 메모리를 너무 쓴다.
  const tools = await startLab({ name: 'node-redis-hot-tools', servers: [{ product: 'valkey' }, { product: 'redis' }], memory: 128, appMemory: 192, lifetime: 300, settings: { maxmemory: '100mb' } });
  t.after(() => tools.stop());
  const run = (...args) => tools.run('redis-hot-key/tools.mjs', ...args);
  const rows = book.experimentRows(0);
  const named = { '42번': HOT, 홈: 'page:home' };
  const mixes = ['half', 'big', 'even'];
  const valkey = [];
  for (const mix of mixes) valkey.push(await run('valkey', mix));
  const redis = [];
  for (const mix of mixes) redis.push(await run('redis', mix));

  await t.test('Valkey는 기본값에서 빈 목록이고, 켜면 횟수로 고른다', () => {
    assert.deepEqual(valkey[0].off, []);
    assert.deepEqual(valkey[0].defaults, { 'hotkeys-sampling-percentage': '1', 'hotkeys-top-k': '0', 'hotkeys-window-seconds': '1' });
    const tops = valkey.map(({ lists }) => new Set(lists.map(([first]) => first)));
    assert.deepEqual(rows.map((row) => row[1]), ['매번 42번', '매번 42번', '볼 때마다 다름']);
    assert.deepEqual([...tops[0], ...tops[1]], [HOT, HOT]);
    assert.ok(tops[2].size >= 4, `${[...tops[2]]}`);
    assert.ok(valkey[2].lists.every((list) => list.length > 0), '고르게 흩어져도 목록은 채워진다');
  });
  await t.test('Redis는 CPU와 바이트로 고른다', () => {
    [0, 1].forEach((i) => assert.deepEqual([redis[i].cpu[0], redis[i].net[0]], [named[rows[i][2]], named[rows[i][3]]]));
    const lead = ({ cpu, net }) => [cpu[1] / cpu[3], net[1] / net[3]];
    assert.ok(lead(redis[0])[0] > 100);
    // CPU 시간은 명령 하나가 잠깐 늦어도 튄다. 핫키의 100배와 갈리는지만 본다.
    const [cpu, net] = lead(redis[2]);
    assert.ok(cpu < 20 && net < 2, `고를 때 1위와 2위의 차이 ${cpu}, ${net}`);
    assert.deepEqual(rows[2].slice(2), ['몇 배 안쪽', '1, 2위가 비슷']);
    near(redis[1].net[1] / redis[1].net[3], 9, 0.15);
  });
  await t.test('Redis의 명령은 Valkey에서 오류다', async () => {
    const { onValkey } = await run('wrongCommand');
    assert.equal(onValkey.ok, false);
  });
  await t.test('--hotkeys는 LFU일 때만 되고 맨 위가 42번이다', async () => {
    [1, 2].forEach((server) => assert.throws(() => tools.cli(['--hotkeys'], server), /LFU/));
    await run('lfu', 'half');
    for (const server of [1, 2]) {
      const [first] = tools.cli(['--hotkeys'], server).split('\n').filter((line) => line.startsWith('hot key found'));
      assert.match(first, /"product:42"/);
    }
  });
});
