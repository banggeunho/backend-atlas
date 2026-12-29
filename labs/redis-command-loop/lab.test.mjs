// 원고의 명령과 코드, 결과 표를 읽어 견준다. LAB_PRODUCT=redis로 다른 제품을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const isValkey = product === 'valkey';
const book = openChapter('redis/02-command-loop');
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
let lab;
const scene = (...args) => lab.run('redis-command-loop/scenes.mjs', ...args);
const commandsOf = (title) => book.codeOf(title).split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(' '));

before(async () => {
  lab = await startLab({ name: 'node-redis-command-loop', product });
  const { keys } = await scene('load');
  assert.equal(keys, 1_000_005);
});
after(() => {
  if (!lab) return;
  try {
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
    assert.deepEqual(lab.oomKilled(), []);
  } finally {
    lab.stop();
  }
});

test('본문에 적은 기본값', async () => {
  const defaults = await scene('defaults');
  assert.deepEqual(['slowlog-log-slower-than', 'slowlog-max-len', 'io-threads', 'hz', 'busy-reply-threshold'].map((name) => defaults[name]), ['10000', '128', '1', '10', '5000']);
  assertSays(`기본 기준은 ${defaults['slowlog-log-slower-than'] / 1000}ms입니다`, `기본은 ${defaults['slowlog-max-len']}건만 남아`, `기본값은 ${defaults.hz}이고 1초에 ${defaults.hz}번`, `두 제품 모두 기본값은 ${defaults['io-threads']}이고`, `${defaults['busy-reply-threshold'] / 1000}초(\`busy-reply-threshold\`의 기본값)`);
  if (isValkey) assert.deepEqual([defaults['commandlog-reply-larger-than'], defaults['commandlog-request-larger-than']], [String(1024 ** 2), String(1024 ** 2)]);
  assertSays('1MiB를 넘는 요청과 응답도');
  assert.ok(['used_cpu_user_main_thread', 'used_cpu_sys_main_thread'].every((name) => defaults.cpu.includes(name)));
});

test('짧은 명령만 있으면 느린 명령 기록이 비어 있다', async () => {
  const { slow, get, keys } = await scene('normal');
  assert.deepEqual([slow, get.calls, keys.calls], [[], 200, 0]);
});

const rows = book.experimentRows(0);

test('원고의 계산: 줄 선 시간은 앞 명령들의 실행 시간을 더한 것이다', () => {
  const { states } = book.figureOf('긴 명령 하나는 뒤의 넷을 얼마나 밀까?');
  const names = { short: ['GET', 'GET', 'GET', 'GET', 'GET'], keys: ['KEYS', 'GET', 'GET', 'GET', 'GET'] };
  for (const state of states) {
    let start = 0;
    state.rows.forEach((row, i) => {
      const value = names[state.id][i] === 'KEYS' ? 480 : 0.01;
      const waited = start >= 1 ? `${Math.floor(start)}ms 기다림, ` : '';
      assert.deepEqual([row.label, row.value, row.display], [`연결 ${i + 1}: ${names[state.id][i]}`, value, `${waited}실행 ${value}ms`]);
      assert.ok(Math.abs(row.start - start) < 1e-6);
      start += value;
    });
  }
  const facts = book.chapter.situation.facts.map(({ value }) => value);
  assert.deepEqual(facts, ['1,000만 개', '480ms', '200ms', 'KEYS 1건']);
  assertSays('다섯째 명령도 0.04ms만', '시작하고 100ms가 지났을 때', `약 ${480 - 100}ms 뒤에 실행된다`, `코어 네 개 가운데 셋이 노는데도`, `전체 CPU 사용률은 ${100 / 4}%로`, '1,000만 개를 1,000개쯤씩 나눠 1만 번쯤', '실험의 키는 상황의 10분의 1');
});

test('실험 표의 머리글과 조건', () => {
  assert.deepEqual([tableOf(0)[0], tableOf(1)[0]], [['훑는 방법', '실행 시간 안에 답한 GET', '느린 명령 기록'], ['장면', '결과']]);
  assert.match(experiments[0].setup, /키 100만 개.*`GET` 다섯 개.*기본값 10ms/);
});

test('KEYS가 실행되는 동안의 GET은 뒤에 답하고 기록에 남지 않는다', async () => {
  const result = await scene('keys');
  assert.equal(result.overlapped, true, 'KEYS가 먼저 끝나 겹치지 않음');
  assert.deepEqual(rows[0], ['KEYS 한 번', `${result.during} / 5`, `${result.slow[0]} ${result.slow.length}건`]);
  assert.deepEqual([result.getCalls, result.head.startsWith('*1000000')], [5, true]);
  assert.ok(result.getUsec < 1000);
  if (result.during === 0) assertSays('`KEYS`를 보낸 때부터 서버가 기록한 실행 시간만큼 지날 때까지 답을 받은 `GET`은 없었습니다');
});

test('SCAN으로 나누면 훑는 도중에 GET이 답한다', async () => {
  const result = await scene('scan');
  assert.deepEqual(rows[1], ['SCAN 약 1,000번', `${result.answeredAt.filter((at) => at < result.calls).length} / 5`, '없음']);
  assert.deepEqual([result.slow, result.found], [[], 1_000_000]);
  assert.ok(Math.abs(result.calls - 1000) < 50 && result.sizes[0] < result.sizes[1]);
  assert.deepEqual(await scene('emptyPage'), { finished: false, keys: [] });
});

test('한 번에 하나씩: NX는 하나만 성공하고, BLPOP은 자기 연결만, 스크립트와 묶음은 모두를 멈춘다', async () => {
  const [once, blpop, script, exec] = [await scene('onlyOnce'), await scene('blpop'), await scene('script'), await scene('exec', 300_000)];
  assert.deepEqual([script.overlapped, exec.overlapped, exec.replies], [true, true, 300_000]);
  assert.deepEqual([blpop.still, blpop.popped.element], ['1', 'a']);
  assert.deepEqual(book.experimentRows(1), [
    [`연결 ${once.ok + once.empty}개의 SET … NX`, `OK ${once.ok}개, 빈 응답 ${once.empty}개`],
    ['BLPOP이 기다리는 동안의 GET', blpop.answered === 'user0' ? '바로 답함' : '기다림'],
    [`스크립트 실행 중의 GET ${script.getCalls}개`, script.during === 0 ? '실행 시간 안에는 답 없음' : '도중에 답함'],
    ['EXEC 실행 중의 GET 5개', exec.during === 0 ? '실행 시간 안에는 답 없음' : '도중에 답함'],
  ]);
  assert.deepEqual(script.slow, ['EVAL']);
  if (blpop.answered === 'user0' && blpop.still === '1') assertSays('기다리는 명령은 자기 연결만 멈추고, 실행 중인 스크립트와 묶음은 모두를 멈춥니다', '**그 연결만** 응답을 받지 못한 채 남고');
  // 기록에 남는지는 제품마다 다르지만, 진단에서 보라고 한 exec의 시간은 두 제품 모두에 있다.
  assert.deepEqual(exec.slow, isValkey ? ['EXEC'] : []);
  assert.ok(exec.calls === 1 && exec.usec / exec.calls > 10_000, `exec ${exec.usec}`);
  assertSays('짧은 `GET`도 30만 개를 묶으면', '`EXEC`는 Valkey 9.2에만 남았고 **Redis 8.12의 기록은 비어 있었습니다.**', '`exec`의 평균이 10ms를 넘으면');
});

test('원고의 SET … NX는 처음에만 OK다', () => {
  const [command] = commandsOf('선착순 한 명에게만 주는 쿠폰');
  lab.cli(['DEL', command[1]]);
  assert.deepEqual([lab.cli(command), lab.cli(command)], ['OK', '']);
});

test('응답만 잃고 다시 보낸 SET … NX는 내가 썼는데도 빈 응답이다', async () => {
  assert.deepEqual(await scene('lostReply'), { again: null, value: 'user7' });
  assertSays('# (nil) → 이미 값이 있다. 내 값일 수도 있다', '내가 쓴 값 때문에 `nil`이 옵니다');
});

test('같은 바퀴에서 먼저 실행된 명령의 응답도 긴 명령이 끝나야 나간다', async () => {
  const { orders, last, early } = await scene('sameTurn');
  assert.deepEqual([orders.toSorted(), last, early], [[1, 2, 3, 4, 5], 6, 0]);
  const { nodes } = book.figureOf('메인 스레드는 한 바퀴에 무슨 일을 할까?');
  assert.deepEqual(nodes.map(({ label }) => label), ['① 도착한 연결 확인', '② 읽고 실행', '③ 주기 작업', '④ 응답 쓰기']);
  assertSays('입출력 스레드를 끈 기본 설정에서는, 긴 명령이 앞서 끝난 명령의 응답까지 늦춥니다');
});

test('원고의 진단 명령: 긴 명령과 큰 응답이 보인다', async () => {
  // 앞 장면의 EXEC도 큰 응답이라, KEYS가 최근 10건에 들도록 바로 앞에서 다시 부른다.
  await scene('keys');
  lab.cli(['EVAL', 'for i = 1, 60000000 do end', '0']);
  const [slowlog, slow, large] = commandsOf('느린 명령과 큰 응답 보기');
  assert.match(lab.cli(slowlog), /EVAL/);
  if (!isValkey) return assert.match(lab.cli(slow), /unknown command/);
  assert.match(lab.cli(slow), /EVAL/);
  return assert.match(lab.cli(large), /KEYS/);
});

test('진단 순서: 기록에 이름과 주소가 있고, 바쁜 메인 스레드가 가려진다', async () => {
  const { idle, busy, usec, startedAt, entry } = await scene('trace');
  const ordinal = (isIt) => ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째'][entry.findIndex(isIt)];
  const [startedSecond, ranFor] = [Math.floor(startedAt / 1000), ordinal((cell) => Math.abs(cell - usec) < usec * 0.01)];
  const finishedAt = ordinal((cell) => Number(cell) > startedSecond && Number(cell) <= startedSecond + Math.ceil(usec / 1e6));
  assertSays(`${finishedAt} 칸은 명령이 끝난 시각(초), ${ranFor} 칸은 실행 시간(마이크로초)`);
  assertSays(`${ordinal((cell) => /:\d+$/.test(cell))} 칸은 클라이언트의 주소, ${ordinal((cell) => cell === 'admin-page')} 칸은 연결의 이름`);
  // CPU를 다른 프로세스와 나누면 실행 시간보다 CPU 시간이 짧다.
  assert.ok(busy > usec / 1e6 * 0.3 && idle < busy / 10, `${idle} ${busy} ${usec}`);
});

test('권한에서 KEYS를 빼면 맺은 연결에서도 바로 거절되고 SCAN은 된다. +@all 앞에 두면 막히지 않는다', async () => {
  const [, command] = manuscript.match(/`(ACL SETUSER [^`]+)`/);
  const { before: allowed, denied, slow, usec, scan, get, wrongOrder } = await scene('denyKeys', ...command.split(' '));
  assert.deepEqual([allowed.ok, denied.ok, scan, get, wrongOrder], [true, false, true, 'user1', true]);
  assert.match(JSON.stringify(denied), /NOPERM/);
  assert.deepEqual([slow, usec], [[], 0]);
  assertSays('바로 `NOPERM` 오류로 끝납니다. `SCAN`은 그대로', '이미 맺은 연결에도 곧바로 적용됩니다', '`+@all`보다 뒤에 둡니다');
});

test('기준을 넘긴 스크립트: 멈추지 않고 BUSY로 답하며, SCRIPT KILL로 끝난다', async () => {
  const { answer, killed, after: value } = await scene('busy');
  assert.match(answer, /^BUSY/);
  assert.deepEqual([killed, value], [false, 'user0']);
  const written = await scene('unkillable');
  assert.match(written.kill, /^UNKILLABLE/);
  assert.equal(written.result, 'done');
  assertSays('아직 아무것도 쓰지 않은 스크립트는 `SCRIPT KILL`로 끝낼 수 있습니다. 하나라도 쓴 스크립트는 거절합니다');
});

test('원고의 점검 코드: 만료가 없던 상품 키에만 걸고, 도중에 GET이 답한다', async () => {
  const result = await scene('fillTtl');
  assert.deepEqual([result.user, result.during, result.expires, result.kept, result.session], ['user1', true, 1_000_000, true, -1]);
  assert.ok(result.count > 100 && result.longest < 200, `GET ${result.count}번, 가장 긴 것 ${result.longest}ms`);
  assert.deepEqual(result.slow, []);
  const [day, keys] = [24 * 3_600, 10_000_000];
  assert.ok(result.range > day - 60 && result.range <= day * 2);
  assert.ok(keys / 600 > 16_000 && keys / 600 < 17_000);
  assertSays('10분에 흩으면 1초에 1만 6,000개가 넘게', `하루에 흩으면 1초에 ${Math.round(keys / day)}개쯤`);
});

test('입출력 스레드를 늘려도 GET은 KEYS 뒤에 답한다', async () => {
  if (!isValkey) {
    await assert.rejects(scene('threads', 4), /can't set immutable config/);
    lab.stop();
    lab = await startLab({ name: 'node-redis-command-loop', product, settings: { 'io-threads': 4 } });
    await scene('load');
  }
  const result = await (isValkey ? scene('threads', 4) : scene('keys'));
  assert.equal(result.overlapped, true);
  assert.equal(lab.cli(['CONFIG', 'GET', 'io-threads']).split('\n')[1], '4');
  assert.deepEqual([result.during, result.slow], [0, ['KEYS']]);
  assertSays('되풀이해도 `KEYS`의 실행 시간 안에 답한 `GET`은 없었습니다', isValkey ? 'Valkey 9.2는 실행 중에 이 수를 바꿀 수 있고' : 'Redis 8.12는 설정을 바꾼 뒤 다시 시작해야');
  // 먼저 끝난 응답이 앞서 나가는지는 실행마다 달라, 견주지 않고 적어만 둔다.
  const { orders, last, early } = await scene('sameTurn');
  console.log('입출력 스레드 4개, 긴 명령보다 먼저 나간 응답', early, orders, last);
});
