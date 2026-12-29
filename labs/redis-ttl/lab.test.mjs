// 원고의 표, 그림, 문장에 적힌 만료와 축출의 결과를 읽어 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/06-ttl');
const blocks = book.chapter.sections.flatMap((section) => section.blocks);
const experiments = blocks.flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const cardOf = (term) => blocks.find(({ card }) => card?.term === term).card;
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const textOf = (cell) => cell.text ?? cell;
// '9만 8,000개쯤' → 98000, '없음' → 0
const countOf = (text) => {
  const [, tenThousands = 0, rest = 0] = text.replaceAll(',', '').match(/^(?:(\d+)만)?\s*(\d+)?/);
  return Number(tenThousands) * 10_000 + Number(rest);
};
const minutes = (text) => Number(text.match(/(\d+)분/)[1]);

const peaks = [];
const DEBUG = { 'enable-debug-command': 'yes' };
// 축출 후보를 모아 둔 자리와 쌓인 숫자가 섞이지 않게, 장면마다 새 서버를 쓴다.
const withLab = async (work, options = {}) => {
  const lab = await startLab({ name: 'node-redis-ttl', product, memory: 256, settings: DEBUG, ...options });
  try {
    const result = await work((...args) => lab.run('redis-ttl/scenes.mjs', ...args), lab);
    assert.deepEqual(lab.oomKilled(), []);
    peaks.push(lab.memoryPeakMiB());
    return result;
  } finally {
    lab.stop();
  }
};
after(() => console.log('서버의 최대 메모리(MiB)', Math.max(...peaks)));

test('제품의 기본값: 1초에 10번, 한도 없음, noeviction, 표본 다섯 개', async () => {
  const found = await withLab((scene) => scene('defaults'), { settings: { maxmemory: undefined } });
  assert.deepEqual(found, { hz: '10', 'active-expire-effort': '1', maxmemory: '0', 'maxmemory-policy': 'noeviction', 'maxmemory-samples': '5' });
  assertSays('1초에 10번 돌고', `주기의 25%인 ${1000 / Number(found.hz) / 4}ms쯤`, 'Redis와 Valkey의 기본값은 `noeviction`', 'Redis와 Valkey의 기본값은 한도 없음', '기본값에서 다섯 개쯤 뽑아');
});

test('만료된 키는 읽거나 뒤에서 훑을 때 지워지고, 알림도 그때 온다', async () => {
  const found = await withLab((scene) => scene('lazyAndSweep'));
  assert.deepEqual(found, { left: [100, 99, 0], read: null, silent: 0, first: 'batch:0', events: 100 });
  assertSays('시각을 넘기자 알림이 오지 않았고, 키를 읽자 그때 왔습니다');
});

test('그림: 훑기를 이어 가는 비율은 20개 가운데 만료된 수로 정한다', () => {
  const { states } = book.figureOf('훑는 일은 언제 이어지고 언제 멈출까?');
  const drawn = states.map(({ label, nodes }) => [label, nodes.s.sub, nodes.q.sub, nodes.n.tone]);
  const line = (label, expired, goes) => [label, `20개 중 ${expired}개 지움`, `${(expired / 20) * 100}%`, goes ? 'ok' : 'muted'];
  assert.deepEqual(drawn, [line('5개 만료', 5, true), line('1개 만료', 1, false), line('시간을 다 씀', 5, false)]);
  assertSays('20개 중 5개면 25%라 이어 가고, 1개면 5%라 멈춥니다');
});

test('실험: 살아 있는 키에 섞인 만료된 키는 5초 뒤에도 남는다', async () => {
  const [head, ...rows] = tableOf(0);
  assert.deepEqual(head, ['만료된 키', '아직 살아 있는 키', '5초 뒤 남은 만료된 키']);
  assert.deepEqual(rows.map(([gone, alive]) => [countOf(gone), countOf(alive)]), [[500_000, 0], [100_000, 400_000], [20_000, 480_000]]);
  for (const [gone, alive, written] of rows) {
    const { start, left, stale, capped } = await withLab((scene) => scene('share', countOf(gone), countOf(alive), 5));
    assert.equal(start, countOf(gone));
    assert.ok(Math.abs(left.at(-1) - countOf(written)) <= countOf(written) * 0.01, `${gone}: 잰 값 ${left.at(-1)}, 원고 ${written}`);
    if (countOf(alive)) assert.ok(1 - left.at(-1) / start < 0.03 && Number(stale) > 1 && Number(capped) === 0, `${stale} ${capped}`);
  }
  assertSays('TTL이 있는 키 50만 개 가운데', '5초 동안 3%도 치우지 못했습니다');
});

test('그림과 실험: 정책마다 먼저 지워지는 키와, 지울 것이 없을 때의 응답', async () => {
  const { columns, states } = book.figureOf('정책을 바꾸면 여섯 키 가운데 무엇이 먼저 사라질까?');
  assert.deepEqual(columns, ['남은 TTL', '마지막으로 읽은 때']);
  const found = {};
  for (const { id, label, rows } of states) {
    assert.equal(id, label);
    found[id] = await withLab((scene) => scene('evict', id));
    const drawn = rows.filter(({ cells }) => textOf(cells[1]).includes('지움')).map(({ label: key }) => key);
    assert.deepEqual(found[id].evicted.slice(0, 1), drawn, id);
    assert.deepEqual([found[id].seventh, found[id].right], [true, []], '넘긴 쓰기는 성공하고 축출은 다음 명령에서');
  }
  assert.equal(found['volatile-lru'].next, 'OK');

  const said = (answer) => (answer === 'OOM' ? 'OOM 오류' : '성공');
  const none = found.noeviction;
  assert.deepEqual([none.incr, none.del], ['OOM', 1]);
  assert.ok(none.get > 0);
  assert.deepEqual(tableOf(1), [['차례로 보낸 명령', '응답'], ['한도를 넘기는 쓰기', '성공'], ['그다음 SET', said(none.next)], ['읽기', said(none.get)], ['INCR', said(none.incr)], ['DEL', said(none.del)], ['다시 SET', said(none.again)]]);

  const withoutTtl = await withLab((scene) => scene('evict', 'volatile-lru', 'noTtl'));
  assert.deepEqual([withoutTtl.next, withoutTtl.evicted], ['OOM', []]);
});

test('상황과 해결: 배치가 상품을 밀어내고, 서버를 나누면 상품은 그대로다', async () => {
  const [shared, split] = await withLab(async (scene) => [await scene('batch', 1), await scene('batch', 2)], { servers: 2, memory: 128 });
  assert.ok(shared.alive < shared.products && shared.evicted > 0);
  assert.equal(shared.expired, 0);
  assert.equal(split.alive, split.products);
  assert.ok(split.evicted > 0, '추천끼리는 자리를 다툰다');
  assert.deepEqual(book.figureOf('배치의 서버를 나누면 무엇이 달라질까?').states.map(({ label, nodes }) => [label, nodes.s.sub]), [['함께 씀', '상품이 밀려남'], ['나눔', '상품만']]);
});

test('그림: 값을 고치는 명령 뒤의 TTL', async () => {
  const found = await withLab((scene) => scene('rewrite'));
  const names = { 'SET … KEEPTTL': 'KEEPTTL', 'GETEX … EX': 'GETEX' };
  const word = (ttl) => {
    if (ttl === -1) return '없어짐';
    return ttl > 3_600 ? '새로 정함' : '그대로';
  };
  const { columns, rows } = book.figureOf('어떤 명령이 TTL을 없애고 어떤 명령이 남길까?');
  assert.equal(columns[0], '실행한 뒤의 TTL');
  assert.deepEqual(rows.map(({ label }) => names[label] ?? label), Object.keys(found));
  assert.deepEqual(rows.map(({ cells }) => textOf(cells[0])), Object.values(found).map(word));
});

test('원고의 세션 코드는 30분씩 늦추되 처음 로그인한 때부터 12시간을 넘기지 않는다', async () => {
  const [fresh, late, over] = await withLab(async (scene) => [await scene('session', 0), await scene('session', 12 * 3_600 - 600), await scene('session', 12 * 3_600 + 1)]);
  assert.ok(fresh.ttl > 1_790 && fresh.ttl <= 1_800);
  assert.ok(late.ttl > 590 && late.ttl <= 600);
  assert.equal(over.ttl, -2);
});

test('꺼져 있는 동안에도 만료 시각은 그대로 흐른다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'redis-ttl-'));
  try {
    await withLab(async (scene, lab) => {
      const before = await scene('beforeRestart');
      lab.act('shutdown');
      await sleep(4_000);
      lab.act('start');
      assert.deepEqual(await scene('afterRestart'), { at: before.at, short: 0 });
    }, { servers: [{ data }], settings: { ...DEBUG, save: '3600 1' } });
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
  const [whole, off, left] = cardOf('만료 시각은 서버의 시계를 따른다').figure.diagram.rows;
  assert.deepEqual([whole.value, off.value, left.value], [60, minutes(off.display), minutes(left.display)]);
  assert.deepEqual([left.start, left.value], [off.start + off.value, whole.value - off.start - off.value]);
});

test('그림과 설정: 한도 8GB는 넘치고 6GB는 남는다', async () => {
  const totals = book.figureOf('8GB 서버의 메모리는 어디에 쓰일까?').states.map(({ label, note, rows }) => {
    rows.forEach(({ value, display }) => assert.equal(display, `${value}GB`));
    const total = rows.reduce((sum, { value }) => sum + value, 0);
    assert.ok(note.startsWith(`모두 ${total}GB라`));
    return [label, total];
  });
  assert.deepEqual(totals, [['한도 8GB', 9.5], ['한도 6GB', 7.5]]);
  assertSays(`8GB라면 데이터에는 ${8 * 0.75}GB까지`);
  await withLab(async (scene, lab) => {
    const commands = book.codeOf('한도와 정책 정하기(8GB 서버의 예)').split('\n').filter((line) => line.startsWith('CONFIG'));
    commands.forEach((command) => assert.equal(lab.cli(command.split(' ')), 'OK'));
    assert.match(lab.cli(['INFO', 'memory']), /maxmemory_human:6\.00G[^]*maxmemory_policy:allkeys-lru/);
  });
});

test('진단: 정상인 서버의 값', async () => {
  const { keyspace, ...found } = await withLab((scene) => scene('normal'));
  assert.deepEqual(found, { expired: '0', evicted: '0', stale: '0.00', capped: '0', maxmemory: '0', policy: 'noeviction' });
  assert.match(keyspace, /^keys=1000,expires=1000,/);
});
