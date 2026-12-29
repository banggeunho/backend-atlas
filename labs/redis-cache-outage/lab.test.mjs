// 원고의 코드, 결과 표, 그림, 계산을 읽어 견준다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/12-cache-outage');
const blocks = book.chapter.sections.flatMap((section) => section.blocks);
const headerOf = (index) => blocks.filter((block) => block.experiment)[index].experiment.output.split('\n')[0].split('\t');
let lab;
const guard = (...args) => lab.run('redis-cache-outage/guards.mjs', ...args);
const wait = (...args) => lab.run('redis-cache-outage/waits.mjs', ...args);

before(async () => { lab = await startLab({ name: 'node-redis-cache-outage', product: process.env.LAB_PRODUCT, lifetime: 600 }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('없는 상품을 조회한 결과가 표와 같다', async () => {
  const row = async (label, kind, saved) => {
    const { reads, keys } = await guard('missing', kind, saved);
    return [label, saved === 'yes' ? '함' : '안 함', reads.toLocaleString('en-US'), keys.toLocaleString('en-US')];
  };
  assert.deepEqual(headerOf(0), ['조회', '“없음” 저장', 'DB 조회', '늘어난 키']);
  assert.deepEqual(book.experimentRows(0), [
    await row('같은 번호 100번', 'same', 'no'), await row('같은 번호 100번', 'same', 'yes'),
    await row('다른 번호 1,000개', 'many', 'no'), await row('다른 번호 1,000개', 'many', 'yes'),
  ]);
});

test('등록할 때 키를 지워야 바로 보이고, 늦은 “없음”은 표식으로 막는다', async () => {
  const [left, removed, late] = [await guard('register', 'left'), await guard('register', 'del'), await guard('register', 'late')];
  assert.equal(left.seen, null);
  assert.ok(left.ttl > 25 && left.ttl <= 30);
  assert.equal(removed.seen.id, 42);
  assert.deepEqual([late.seen, late.ttl > 25], [null, true]);
  assert.deepEqual(await guard('leased'), { late: 0, left: 0, onTime: 1, value: 'none' });
});

test('“없음”이 메모리를 채우면 상품이 밀려난다', async () => {
  const seen = await guard('crowdedOut');
  console.log('밀려난 상품', JSON.stringify(seen));
  assert.equal(seen.before, 2000);
  assert.ok(seen.left < seen.before);
});

test('있을 수 없는 번호만 거른다', async () => {
  const seen = Object.fromEntries(await guard('shape'));
  assert.deepEqual(Object.entries(seen).filter(([, right]) => right).map(([id]) => id).sort(), ['1', '42', '9999999999']);
});

const label = ({ state, ms }) => {
  if (state === 'waiting') return '9초 뒤 성공';
  assert.equal(state, 'failed');
  if (ms < 80) return '바로 실패';
  if (ms < 900) return '0.1초 뒤 실패';
  if (ms < 3000) return '1초 뒤 실패';
  return '약 5초 뒤 실패';
};

test('멈춘 서버와 꺼진 서버의 결과가 표와 같다', async () => {
  const [paused, off] = [await wait('paused'), await wait('off')];
  const names = { basic: '기본값', noQueue: 'disableOfflineQueue', inFlight: 'timeout + rejectInFlight', race: 'Promise.race', socket: 'socketTimeout' };
  assert.deepEqual(headerOf(1), ['설정', '멈춤', '꺼짐']);
  assert.deepEqual(book.experimentRows(1), Object.entries(names).map(([key, name]) => [name, label(paused.during[key]), label(off.during[key])]));
  ['basic', 'noQueue'].forEach((key) => assert.deepEqual([paused.after[key].state, paused.after[key].value], ['ok', 'one']));
  assert.ok(Object.values(paused.next).every((value) => value === 'two'));
  assert.deepEqual([paused.during.inFlight.name, paused.during.socket.name, off.during.basic.name], ['TimeoutReadError', 'SocketTimeoutError', 'TimeoutError']);
  assert.deepEqual([paused.rejections, off.rejections], [[], []]);
});

test('socketTimeout은 요청이 이어지면 걸리지 않고, 조용하면 정상인 연결도 끊는다', async () => {
  const { during, quiet } = await wait('busySocket');
  assert.equal(during.state, 'waiting');
  assert.equal(quiet.name, 'SocketTimeoutError');
  assert.equal((await wait('quietSocket')).error, 'SocketTimeoutError');
});

test('끊은 뒤 다시 붙는 것은 reconnectStrategy를 정했을 때뿐이다', async () => {
  const [own, usual] = [await wait('socketAfter', 'own'), await wait('socketAfter', 'default')];
  assert.deepEqual([own.sent.name, own.unsent.value, own.next.value], ['SocketTimeoutError', 'one', 'one']);
  assert.deepEqual([usual.sent.name, usual.unsent.state, usual.next.ok], ['SocketTimeoutError', 'failed', false]);
});

test('늦게 온 실패는 처리되지 않은 오류가 되지 않는다', async () => {
  const seen = await wait('lateFailure');
  assert.deepEqual([seen.raced, seen.rejections], ['시간 초과', []]);
  assert.ok(seen.late);
});

test('connect()는 붙을 때까지 끝나지 않고, 오류를 듣지 않으면 프로세스가 끝난다', async () => {
  const seen = await wait('startWhileOff');
  assert.deepEqual([seen.during, seen.asked], ['waiting', 'ClientOfflineError']);
  assert.ok(seen.crashed);
});

test('네 단계: 한도만큼만 DB로 가고 나머지는 바로 답한다', async () => {
  for (const how of ['pause', 'kill']) {
    const none = await guard('storm', how, 'no', 'no');
    assert.deepEqual([none.during.db, none.during.ok + none.during.failed], [100, 0]);
    const cold = await guard('storm', how, 'yes', 'no');
    assert.deepEqual([cold.during.db, cold.during.failed, cold.during.messages], [15, 85, ['DB 조회가 넘침']]);
    assert.deepEqual(cold.after, { ok: 15, failed: 85 });
    const warm = await guard('storm', how, 'yes', 'yes');
    assert.deepEqual([warm.during.db, warm.during.ok, warm.during.failed, warm.after.ok], [15, 85, 0, 100]);
  }
  assert.deepEqual(await guard('oldValue', 'kept'), { id: 1, price: 12_000 });
  for (const kind of ['deleted', 'expired']) assert.equal(await guard('oldValue', kind), '오류', kind);
  assert.match(book.text, /상품 100개를 함께 조회했습니다.*\*\*15개만 DB로 갔고\*\*, 85개는/);
});

test('다섯 번 실패하면 멈추고, 5초에 하나만 묻고, 성공하면 모두 묻는다', async () => {
  const none = { asked: 0, ok: 0 };
  assert.deepEqual(await guard('breaker'), { four: 4, next: 1, early: none, trial: { asked: 1, ok: 0 }, after: none, back: { asked: 1, ok: 1 }, open: { asked: 100, ok: 100 } });
  assert.deepEqual(await guard('lateSuccess'), { early: 'ok', asked: 0 });
  assert.deepEqual(await guard('lateFailure'), { asked: 1 });
});

test('빈 캐시로 돌아와도 한도만큼만 채운다', async () => {
  assert.deepEqual(await guard('refill'), { empty: 0, waves: [15, 15, 15, 15, 15, 15, 10] });
});

test('본문과 그림의 계산이 맞다', async () => {
  const [perSecond, hit, bear, cost, servers] = [10_000, 95, 3, 0.04, 4];
  const usual = perSecond * (100 - hit) / 100;
  const most = usual * bear;
  assert.deepEqual([usual, perSecond / usual, most, perSecond - most], [500, 20, 1500, 8500]);
  assert.deepEqual([Math.round(most * cost), Math.round(most * cost / servers), usual * cost / servers], [60, 15, 5]);
  assert.match(book.codeOf('DB로 가는 동시 조회 수 제한하기'), /const LIMIT = 15;/);
  assert.deepEqual([perSecond / servers * 5, perSecond / servers * 0.1, (perSecond - most) * 10, Math.round(20_000 / most)], [12_500, 250, 85_000, 13]);
  for (const words of ['초당 500번', '평소의 20배', '초당 1,500번', '8,500번', '동시에 60개', '한 대에 15개', '12,500개', '0.1초면 250개', '8만 5천 개', '약 13초', '동시에 5개쯤']) assert.ok(book.text.includes(words), words);
  const { rows } = book.figureOf('히트율이 높으면 캐시 없이도 안전할까?');
  rows.forEach(({ label: name, value, display }) => assert.deepEqual([value, display], [Math.round(100 / (100 - Number(name.match(/\d+/)[0]))), `${value}배`]));
  assert.deepEqual(await guard('throughput'), { usual: 375, slow: 195 });
});

test('진단 명령: 정상, 멈춤, 꺼짐이 다르게 보인다', () => {
  const [ping, stats] = book.codeOf('캐시 서버가 답하는지 보기').replaceAll('\\\n', '').split('\n').filter((line) => line && !line.startsWith('#'));
  const inApp = (command) => spawnSync('docker', ['exec', '-e', 'CACHE_HOST=127.0.0.1', '-e', 'CACHE_PORT=6379', lab.servers[0], 'sh', '-c', command.replace('valkey-cli', `${process.env.LAB_PRODUCT ?? 'valkey'}-cli`)], { encoding: 'utf8' });
  assert.match(inApp(ping).stdout, /PONG/);
  assert.match(inApp(stats).stdout, /keyspace_hits:\d+[\s\S]*keyspace_misses:\d+/);
  assert.match(inApp('valkey-cli INFO server').stdout, /uptime_in_seconds:\d+/);
  const refused = inApp('timeout 1 valkey-cli -p 6399 PING');
  assert.match(refused.stderr + refused.stdout, /Could not connect/);
  // 응답하지 않는 상태는 다른 연결의 긴 스크립트로 만든다. 컨테이너를 멈추면 그 안에서 물을 수 없다.
  const busy = inApp("(valkey-cli EVAL 'while true do end' 0 >/dev/null 2>&1 &) ; sleep 0.3");
  assert.equal(busy.status, 0);
  const stuck = inApp(ping);
  inApp('valkey-cli SCRIPT KILL');
  assert.deepEqual([stuck.status, stuck.stdout], [124, '']);
});
