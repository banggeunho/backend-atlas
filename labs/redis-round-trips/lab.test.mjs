// 원고의 코드, 결과 표, 계산을 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/03-round-trips');
let lab;
const scene = (...args) => lab.run('redis-round-trips/scenes.mjs', ...args);
const headerOf = (index) => book.chapter.sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.output.split('\n')[0].split('\t');
const won = (price) => Number(price).toLocaleString('en');

before(async () => { lab = await startLab({ name: 'node-redis-round-trips', product: process.env.LAB_PRODUCT }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('네 방법의 명령 수와 소켓을 읽은 횟수가 표와 같다', async () => {
  assert.deepEqual(headerOf(0), ['방법', '실행한 명령', '소켓을 읽은 횟수']);
  const kinds = { '반복문의 await': 'loop', 'Promise.all': 'all', execAsPipeline: 'pipeline', MGET: 'mget' };
  const measured = [];
  for (const [label, kind] of Object.entries(kinds)) {
    const { reads, calls, count } = await scene('reads', kind);
    assert.equal(count, 50);
    measured.push([label, `${kind === 'mget' ? 'MGET' : 'GET'} ${calls}번`, `${reads}번`]);
  }
  assert.deepEqual(book.experimentRows(0), measured);
});

test('큰 값은 함께 보내도 여러 번 나누어 읽는다', async () => {
  const { reads } = await scene('bigWrites');
  console.log('100KB SET 50개를 읽은 횟수', reads);
  assert.ok(reads > 1);
});

test('파이프라인 사이에는 다른 연결의 쓰기가 끼어들고, MGET과 스크립트에는 끼어들지 못한다', async () => {
  assert.deepEqual(headerOf(1), ['방법', '처음 읽은 값', '끝에 읽은 값']);
  const row = async (label, kind) => { const { first, last } = await scene('interleave', kind); return [label, won(first), won(last)]; };
  assert.deepEqual(book.experimentRows(1), [await row('파이프라인', 'pipeline'), await row('MGET', 'mget'), await row('Lua 스크립트', 'script')]);
});

test('BLPOP 뒤의 GET은 같은 연결이면 함께 기다리고, 다른 연결이면 바로 답을 받는다', async () => {
  assert.deepEqual(await scene('blocked'), { other: 'user7', waited: true, order: ['BLPOP', 'GET'], cmd: 'blpop' });
  assert.deepEqual(await scene('separate'), { answered: 'user7', sent: ['a', 'b'] });
});

test('큰 응답 뒤의 짧은 응답은 같은 연결에서만 늦는다', async () => {
  assert.deepEqual(await scene('bigReply'), { other: 'user7', waited: true, order: ['report', 'session'] });
});

test('구독한 연결의 GET: RESP2는 오류, RESP3는 된다', async () => {
  const old = await scene('subscribed', 2);
  assert.equal(old.ok, false);
  assert.match(old.message, /only|subscribe/i);
  assert.equal((await scene('subscribed', 3)).ok, true);
});

test('연결을 함께 쓰면 WATCH의 표시가 사라져 막아야 할 쓰기가 통과한다', async () => {
  assert.deepEqual(await scene('sharedWatch'), { unrelated: true, first: true, guarded: 'WatchError' });
});

test('하나만 실패해도 전체가 실패하고, 나머지는 실행된다. allSettled는 나눠 보여 준다', async () => {
  assert.deepEqual(await scene('failures'), { all: false, pipeline: false, each: ['fulfilled', 'rejected', 'fulfilled'], count: '2' });
});

test('응답을 받지 못하고 끊기면 실패로 나온 명령도 실행돼 있다', async () => {
  assert.deepEqual(await scene('lostReplies'), { rejected: 50, count: '50', coupon: false, again: -1 });
});

test('MULTI와 스크립트는 도중에 실패해도 앞의 쓰기가 남는다', async () => {
  assert.deepEqual(await scene('noRollback'), { ok: [false, false], left: ['1', '1', '1', null] });
});

test('MGET은 없는 키와 문자열이 아닌 키를 모두 null로 돌려준다', async () => {
  assert.deepEqual(await scene('mgetWrongType'), { mget: ['x', null, null], get: false });
});

test('풀에 돌려준 연결에 WATCH가 남으면 다음 쓰기가 취소되고, UNWATCH를 부르면 저장된다', async () => {
  assert.deepEqual(await scene('leftoverWatch', 'false'), { saved: false, name: 'WatchError' });
  assert.deepEqual(await scene('leftoverWatch', 'true'), { saved: true, name: null });
});

test('쿠폰: 읽고 줄이면 둘 다 받고, 스크립트는 하나만 받는다', async () => {
  assert.deepEqual(await scene('coupon'), { apart: [0, -1], together: [0, -1], reads: 1, left: '0', missing: -1 });
});

test('나눠 보내기: 2,500개는 세 번으로 나뉘고 순서를 지킨다', async () => {
  const { reads, count, first } = await scene('batches', 2_500);
  console.log('2,500개를 1,000개씩 읽은 횟수', reads);
  assert.deepEqual([count, first], [2_500, 'x']);
  assert.ok(reads >= 3 && reads < 50);
  assert.match(book.codeOf('한 번에 보낼 개수를 정해 나눠 보내기'), /^const N = 1000;/);
  assert.match(book.text, new RegExp(`2,500개라면 왕복은 ${['', '', '', '세'][Math.ceil(2_500 / 1_000)]} 번쯤`));
});

test('응답을 읽지 않으면 이어 보낸 수만큼 서버의 메모리에 쌓인다', async () => {
  const { small, large } = await scene('unread');
  console.log('쌓인 응답(바이트) 1,000개와 20,000개', small, large);
  // 커널의 소켓 버퍼로 넘어간 만큼은 회차마다 달라, 원고의 어림수와 15% 안에서 견준다.
  const written = Number(book.text.match(/2만 개를 .*?(\d+)MB쯤/)[1]) * 10 ** 6;
  assert.ok(Math.abs(large - written) < written * 0.15 && large > small * 10);
});

test('상황의 고침: 메인 화면의 왕복이 400번에서 한 번쯤으로 준다', async () => {
  const { before, after: fixed, filled } = await scene('mainScreen');
  console.log('메인 화면을 고친 뒤 읽은 횟수', fixed);
  assert.match(book.text, new RegExp(`왕복은 ${before}번에서 한 번쯤`));
  assert.ok(filled && fixed <= 3);
});

test('작은 풀: 기다리는 명령이 함께 쓰는 연결을 막지 않고, WATCH도 지켜진다', async () => {
  assert.deepEqual(await scene('pool'), { answered: 'user7', got: ['a', 'b'], guarded: 'WatchError' });
});

test('진단: valkey-cli --latency는 최소, 최대, 평균, 횟수를 낸다', () => {
  assert.match(lab.cli(['--latency']).trim(), /^[\d.]+ [\d.]+ \d+\.\d+ \d+$/);
});

test('진단: 비율은 함께 보낼 때만 커지고, 읽은 횟수는 세 방법에서 모두 준다', async () => {
  const seen = {};
  for (const kind of ['loop', 'mget', 'all', 'pipeline']) seen[kind] = await scene('ratio', kind);
  console.log('목록 하나를 스무 번', JSON.stringify(seen));
  const ratio = ({ commands, reads }) => Math.round(commands / reads);
  assert.deepEqual(Object.values(seen).map(ratio), [1, 1, 50, 50]);
  assert.deepEqual(Object.values(seen).map(({ reads }) => Math.round(reads / 20)), [50, 1, 1, 1]);
  assert.match(book.steps.at(-1).judge, /50번에서 한 번쯤.*비율이 1입니다/);
});

test('원고의 계산: 왕복과 실행, 연결 수', async () => {
  const [RTT, RUN, IDS] = [0.5, 0.01, 50];
  assert.equal((IDS * (RTT + RUN)).toFixed(1), '25.5');
  const bars = Object.fromEntries(book.figureOf('25.5ms는 어디에서 쓴 시간일까?').states.map(({ id, rows }) => [id, rows.map(({ value }) => value)]));
  assert.deepEqual(bars, { loop: [IDS * RTT, IDS * RUN], once: [RTT, IDS * RUN] });
  assert.equal(Math.round(8 * IDS * (RTT + RUN)), 204);
  assert.ok(RTT + 8 * IDS * RUN < 5);
  const { maxclients, grown } = await scene('limits');
  const connections = (perProcess) => 20 * 4 * perProcess;
  const rows = book.figureOf('프로세스마다 연결을 늘리면 모두 몇 개가 될까?').rows.map(({ value, display }) => [value, display]);
  assert.deepEqual(rows, [connections(2), connections(50), connections(50) * 2, Number(maxclients)].map((n) => [n, `${n.toLocaleString('en')}개`]));
  assert.equal(grown, 3);
  assert.match(book.text, /50 × 0\.51 = 25\.5ms/);
  assert.ok(book.chapter.predict.options.find(({ correct }) => correct).text.includes(`약 ${Math.round((IDS * RTT + IDS * RUN / 2) * 10 + 1e-6) / 10}ms`));
  assert.match(book.text, new RegExp(`20 × 4 × 2 = ${connections(2)}개`));
  assert.ok(book.text.includes(`기본값은 ${Number(maxclients).toLocaleString('en')}입니다`));
  assert.ok(book.text.includes('4,000개입니다') && book.text.includes('8,000개까지'));
});
