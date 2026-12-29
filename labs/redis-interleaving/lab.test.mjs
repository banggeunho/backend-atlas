// 원고의 코드, 결과 표, 그림, 계산을 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/13-interleaving');
const headerOf = (index) => book.chapter.sections.flatMap((section) => section.blocks).filter((block) => block.experiment)[index].experiment.output.split('\n')[0].split('\t');
let lab;
const scene = (...args) => lab.run('redis-interleaving/scenes.mjs', ...args);
const LABELS = { readWrite: 'GET 뒤 SET', separate: 'INCR, EXPIRE 따로', multiPlain: 'MULTI, NX 없음', multiNx: 'MULTI, NX 있음', lua: 'Lua', increx: 'INCREX' };

before(async () => { lab = await startLab({ name: 'node-redis-interleaving', product: process.env.LAB_PRODUCT, lifetime: 900 }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('횟수를 세는 여섯 방법의 결과가 표와 같다', async () => {
  const deadOf = ({ count, ttl }) => {
    if (count === 0) return '세지 않음';
    return ttl > 0 ? '만료 있음' : '만료 없음';
  };
  const rows = [];
  for (const [name, label] of Object.entries(LABELS)) {
    const together = await scene('together', name);
    if (name === 'readWrite') assert.equal(together.left, 100);
    rows.push([label, String(together.passed), deadOf(await scene('dies', name)), (await scene('keeps', name)).released ? '풀림' : '안 풀림']);
  }
  assert.deepEqual(headerOf(0), ['방법', '통과한 수', '앱이 꺼진 뒤', '계속 누를 때']);
  assert.deepEqual(book.experimentRows(0), rows);
});

test('만료 없이 남은 키는 다음 요청에서 고쳐진다', async () => {
  for (const name of ['multiNx', 'lua']) assert.equal((await scene('heals', name)).ttl, 60);
  // INCREX는 상한에 닿아 늘리지 않을 때 만료도 걸지 않는다.
  for (const name of ['separate', 'increx']) assert.equal((await scene('heals', name)).ttl, -1);
});

test('INCREX의 둘째 값은 늘어난 양이다', async () => {
  assert.deepEqual(await scene('increx'), { first: [100, 1], second: [100, 0], own: [100, 0], ttl: 60 });
  assert.deepEqual(await scene('increxFloor'), [[0, -1], [0, 0]]);
  assert.match(book.codeOf('INCREX로 줄이기'), /# 1\) 100 {2}2\) 1 .*통과\n# 1\) 100 {2}2\) 0 .*거절/);
});

test('MULTI: 실행 중의 실패는 나머지를 남기고, 줄 세울 때의 실패는 모두 막는다', async () => {
  const { failure, left } = await scene('multiFails');
  assert.equal(failure.name, 'MultiErrorReply');
  assert.deepEqual([failure.replies[0], failure.replies[2], left], [99, 1, ['99', 'user7', '1']]);
  assert.match(failure.replies[1], /^WRONGTYPE/);
  const queued = await scene('queueFails');
  assert.equal(queued.left, '100');
  console.log('줄 세울 때의 오류', queued.message);
  const script = await scene('scriptFails');
  assert.deepEqual([script.ok, script.left], [false, ['1', null]]);
});

test('WATCH: 바뀌면 다시 하고, 함께 쓰는 연결에서는 풀린다', async () => {
  assert.deepEqual(await scene('watch'), { taken: [-1, 0, 1, 2], left: '0', pooled: [0, -1] });
  assert.deepEqual(await scene('sharedWatch', 'own'), { ok: false, name: 'WatchError', left: '0' });
  assert.deepEqual(await scene('sharedWatch', 'shared'), { ok: true, name: null, left: '-1' });
});

test('쿠폰: 한 사람 한 장, 모두 100장', async () => {
  assert.deepEqual(await scene('coupon'), { ok: 100, others: 500, left: '0', got: 100 });
  assert.deepEqual(await scene('couponApart'), { left: '0', got: 2 });
});

test('응답을 잃은 INCR의 결과가 표와 같다', async () => {
  const row = async (label, ...args) => {
    const { failed, names, values } = await scene('lost', ...args);
    console.log(label, names);
    assert.equal(values.length, 1);
    return [label, failed ? `실패 ${failed}개` : '성공 20개', values[0] ?? '없음'];
  };
  assert.deepEqual(headerOf(1), ['경우', '앱이 받은 것', '키마다의 값']);
  assert.deepEqual(book.experimentRows(1), [
    await row('응답을 잃음, node-redis', 'node', 'reply', 'no'), await row('닿지 못함, node-redis', 'node', 'request', 'no'),
    await row('응답을 잃음, 앱이 다시 보냄', 'node', 'reply', 'yes'), await row('응답을 잃음, ioredis 기본값', 'io', 'reply', 'no'),
    await row('응답을 잃음, ioredis 재전송 끔', 'ioOff', 'reply', 'no'),
  ]);
});

test('시간 제한에 걸린 INCR도 실행돼 있다', async () => {
  assert.deepEqual(await scene('timedOut'), { name: 'TimeoutReadError', value: '1' });
});

test('요청 번호를 붙이면 다시 보내도 한 번만 센다', async () => {
  for (const lose of ['reply', 'request']) assert.deepEqual(await scene('numbered', lose), { lost: true, again: '1', value: '1', ttl: 600 });
});

test('창의 경계에서는 199번이 통과한다', async () => {
  assert.deepEqual(await scene('boundary'), { passed: 199, within: true });
  assert.match(book.text, /59초에 99번이 몰리고, 만료되자마자 100번이 또 오면 몇 초 사이에 199번/);
});

test('장바구니: 옮기면서 0 이하를 지우고 만료를 건다', async () => {
  assert.deepEqual(await scene('cartCleans'), { first: 2, moved: [0, { 1: '1', 7: '2' }, 604_800], zero: 0, left: { 1: '1' }, stringTtl: 604_800 });
  assert.deepEqual(await scene('cartRead'), { apart: [0, null], once: ['1', '1', '7', '1'] });
  assert.deepEqual(await scene('firstOnMoved'), { added: 2, ttl: 604_800, removed: 0, left: { 1: '1' } });
});

test('defineScript는 모르는 스크립트를 스스로 다시 보낸다', async () => {
  const seen = await scene('scripts');
  assert.deepEqual([seen.first, seen.sha, seen.again], [1, 40, 2]);
  assert.match(seen.raw, /NOSCRIPT/);
});

test('진단 명령이 만료 없는 키를 가리고 고친다', () => {
  const [ttl, fix] = book.codeOf('풀리지 않는 횟수 키 찾기').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(' '));
  lab.cli(['FLUSHALL']);
  assert.equal(lab.cli(ttl), '-2');
  lab.cli(['SET', ttl[1], '100']);
  assert.equal(lab.cli(ttl), '-1');
  assert.equal(lab.cli(fix), '1');
  assert.equal(lab.cli(ttl), '60');
  assert.equal(lab.cli(fix), '0');
});

test('명령을 하나씩 무작위로 섞는다', { timeout: 600_000 }, async () => {
  const add = (sum, next) => Object.fromEntries(Object.keys(next).map((key) => [key, key === 'most' ? Math.max(sum?.most ?? 0, next.most) : (sum?.[key] ?? 0) + next[key]]));
  const [limits, carts] = [{}, {}];
  for (const name of ['readWrite', 'multiNx', 'lua', 'increx']) for (const seed of [1, 2]) limits[name] = add(limits[name], await scene('shuffle', name, 300, seed));
  for (const pair of ['old-second', 'first-second', 'second-second']) for (const seed of [1, 2, 3]) carts[pair] = add(carts[pair], await scene('carts', pair, 300, seed));
  console.log('무작위로 섞은 결과', JSON.stringify({ limits, carts }));
  assert.ok(limits.readWrite.over > 0 && limits.readWrite.most <= 103);
  ['multiNx', 'lua', 'increx'].forEach((name) => assert.deepEqual([limits[name].over, limits[name].most], [0, 100]));
  assert.ok(carts['old-second'].missing > 0);
  ['first-second', 'second-second'].forEach((pair) => assert.equal(carts[pair].right, carts[pair].rounds));
});
