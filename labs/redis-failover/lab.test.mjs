// 원고의 코드와 명령, 결과 표, 그림을 읽어 견준다. LAB_PRODUCT=redis로 다른 제품을 고른다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const isValkey = product === 'valkey';
const book = openChapter('redis/15-failover');
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const MIB = 1024 ** 2;

const peaks = [];
// 죽인 서버의 최대 메모리는 읽을 수 없으므로 살아남은 서버에서 읽는다.
const withLab = async (work, options = {}) => {
  const lab = await startLab({ name: 'node-redis-failover', product, servers: 2, memory: 96, settings: { 'enable-debug-command': 'yes', maxmemory: 0, dir: '/tmp' }, ...options });
  try {
    const result = await work((...args) => lab.run('redis-failover/scenes.mjs', ...args), lab);
    assert.deepEqual(lab.oomKilled(), []);
    peaks.push(lab.memoryPeakMiB(2));
    return result;
  } finally {
    lab.stop();
  }
};
after(() => console.log('서버 하나의 최대 메모리(MiB)', Math.max(...peaks)));

test('본문에 적은 기본값', () => withLab(async (scene) => {
  const defaults = await scene('defaults');
  const { 'repl-backlog-size': backlog, 'min-replicas-to-write': least, 'min-replicas-max-lag': lag, 'cluster-node-timeout': timeout } = defaults;
  assert.equal(defaults['replica-read-only'], 'yes');
  assert.equal(defaults['repl-backlog-ttl'], '3600');
  assertSays(`최근 ${lag}초(\`min-replicas-max-lag\`의 기본값)`, `기본값은 ${least}이라 거절하지 않습니다`, `\`cluster-node-timeout\`(기본 ${timeout / 1000}초)`);
  assertSays(isValkey ? `Valkey는 ${backlog / MIB}MiB` : `Redis는 ${backlog / MIB}MiB입니다`, '기본값에서는 읽기만 됩니다');
}));

test('실험: 레플리카가 받은 쓰기만 남고, 락과 번호는 두 서버에 겹친다', async () => {
  const lost = await withLab((scene) => scene('lost'));
  const { a, seen, b } = await withLab((scene) => scene('lock'));
  assert.deepEqual([lost.first, lost.second, lost.before], [['OK', 1], ['OK', 0], { primary: 'user42', replica: null }]);
  const shown = (value) => (value === null ? '없음' : '있음');
  assert.deepEqual(tableOf(0), [
    ['장애 앞의 쓰기', '프라이머리의 응답', '승격한 서버에는'],
    ['세션 7(레플리카가 받음)', lost.first[0], shown(lost.after[7])],
    ['세션 42(받기 전)', lost.second[0], shown(lost.after[42])],
    ['앱 서버 A의 락', a.lock === 'OK' ? '잡음' : '못 잡음', shown(seen.lock)],
    ['앱 서버 A가 받은 번호', String(a.number), seen.number],
  ]);
  assert.deepEqual([b.lock, b.number], ['OK', a.number]);
  const [{ captions, events }] = book.figureOf('락을 잡은 쓰기가 사라지면 누가 락을 갖게 될까?').states;
  assert.ok(captions[1].includes(`번호는 ${seen.number}에서 ${a.number}이 됩니다. 서버 2는 아직 락이 없고 번호는 ${seen.number}입니다`));
  assert.ok(captions[4].startsWith(`B도 번호 ${b.number}을 받습니다`));
  assert.deepEqual(events.filter(({ to, label }) => ['a', 'b'].includes(to) && /^\d$/.test(label)).map(({ from, to, label }) => [from, to, label]), [['p', 'a', String(a.number)], ['r', 'b', String(b.number)]]);
  assertSays('프라이머리는 네 쓰기에 모두 성공했다고 답했습니다', `번호는 막기 전에 ${seen.number}였습니다`, '막은 뒤의 셋은 새 프라이머리에 없었습니다');
});

test('원고의 WAIT 코드: 받은 레플리카가 있으면 조용하고, 없으면 알리되 쓰기는 남는다', () => withLab(async (scene) => {
  const { healthy, cutOff, stored, waited } = await scene('confirm');
  assert.deepEqual([healthy, cutOff, stored], [[], ['세션의 복제를 확인하지 못함'], 'user42']);
  assert.ok(waited >= 90, `기다린 시간 ${waited}ms`);
  assertSays('0이 돌아와도 쓰기는 **취소되지 않습니다.**', '길어야 100ms 기다립니다');
}));

test('쓰기를 막는 설정: 막히기 전의 쓰기는 받고 잃는다', () => withLab(async (scene) => {
  const { healthy, early, refused, after: left, seconds } = await scene('minReplicas', book.codeOf('응답하는 레플리카가 없으면 쓰기 막기'));
  assert.deepEqual([healthy, early, left], ['OK', 'OK', null]);
  assert.match(refused, /^NOREPLICAS/);
  assert.ok(seconds >= 9 && seconds < 15, `막히기까지 ${seconds}초`);
  assertSays('길을 막은 바로 뒤의 쓰기는 `OK`를 받았고 장애 조치 뒤에 없었습니다. 시간이 지나서야 `NOREPLICAS` 오류');
}));

test('역할이 바뀐 뒤: 옛 연결은 쓰기만 거절되고, 새 연결은 된다', () => withLab(async (scene) => {
  const { write, read, ready, fresh, role } = await scene('oldConnection');
  assert.match(write, /^READONLY/);
  assert.deepEqual([read, ready, fresh, role], ['10000', true, 'OK', 'slave']);
  assertSays('쓰기가 바로 `READONLY`로 거절됩니다. **읽기는 여전히 성공합니다.**', `새로 맺어도 \`${role}\`면`);
  const old = book.chapter.animation.states.find(({ id }) => id === 'old').events;
  assert.deepEqual(old.filter(({ step }) => step > 1).map(({ from, to, label }) => [from, to, label]), [['a', 'p', 'SET'], ['p', 'a', write.split(' ')[0]], ['a', 'r', '새 연결'], ['a', 'r', 'SET'], ['r', 'a', fresh]]);
}));

test('원고의 다시 연결하는 코드: 스무 개가 함께 거절돼도 연결 하나를 맺고 한 번씩만 실행한다', () => withLab(async (scene) => {
  const { early, failed, views, opened, waits } = await scene('renew');
  assert.match(early, /^READONLY/);
  assert.deepEqual([failed, Number(views), opened], [0, 21, 1]);
  assert.ok(waits.length === 2 && waits.every((ms) => ms >= 0 && ms < 1_000));
  assertSays('새로 맺은 연결은 하나였으며, 값은 정확히 스무 번 늘었습니다', '이름이 아직 옛 서버를 가리킬 때는 다시 보낸 것도 `READONLY`로 실패했습니다');
}));

test('원고의 다시 연결하는 코드: 옛 연결에 답이 오지 않는 명령이 있어도 쓰기는 기다리지 않는다', () => withLab(async (scene) => {
  const { written, waiting, ended } = await scene('renewStuck');
  assert.deepEqual([written, waiting, ended], [2, true, false]);
}));

test('실험: 다시 붙는 경우마다 이어 받거나 전체를 복사한다', async () => {
  const run = (args, options) => withLab((scene) => scene('resync', ...args), options);
  const [, mib, half] = experiments[1].setup.match(/첫 줄이 (\d+)MiB, 둘째 줄이 ([\d.]+)MiB/);
  const results = [
    await run(['gap', mib * MIB]), await run(['gap', half * MIB]),
    await run(['sibling'], { servers: 3 }), await run(['returned']), await run(['returned', 'extra']),
  ];
  const nameOf = ({ full, partial }) => ({ '0,1': '이어 받음', '1,0': '전체 복사' })[`${full},${partial}`] ?? `알 수 없음 ${full},${partial}`;
  const [header, ...rows] = tableOf(1);
  assert.deepEqual(header, ['다시 붙는 경우', 'Valkey', 'Redis']);
  assert.deepEqual(rows.map(([label]) => label), [`같은 프라이머리, ${mib}MiB 밀림`, `같은 프라이머리, ${half}MiB 밀림`, '승격한 서버에 다른 레플리카가', '옛 프라이머리가 똑같은 데이터로', '옛 프라이머리가 혼자 쓴 것을 갖고']);
  assert.deepEqual(rows.map((row) => row[isValkey ? 1 : 2]), results.map(nameOf));
  assert.deepEqual(results.slice(3).map(({ kept, extra }) => [kept, extra]), [['user7', null], ['user7', null]]);
  assertSays('붙은 뒤에는 그 서버에서도 사라졌습니다', '첫 줄만 두 제품이 달랐습니다');
});

test('레플리카에서 읽기: 옛 값이 나올 수 있고, 만료된 키는 없다고 답하되 메모리에는 남는다', async () => {
  assert.deepEqual(await withLab((scene) => scene('staleRead')), { primary: '9000', replica: '10000' });
  assert.deepEqual(await withLab((scene) => scene('expired')), { alive: 'user7', gone: { value: null, keys: 1 }, after: 0 });
  assertSays('레플리카가 스스로 지우지 않고 없다고만 답합니다');
});

test('계획된 교체: FAILOVER 도중에 OK를 받은 쓰기는 모두 남는다', () => withLab(async (scene) => {
  const { accepted, ok, views } = await scene('planned');
  assert.equal(accepted, 'OK');
  assert.ok(ok > 50);
  assert.equal(views, ok);
  assertSays('`OK`를 받은 쓰기가 모두 남았습니다');
}));

test('진단: 이어진 레플리카의 상태와, 명령과 칸의 이름', () => withLab(async (scene) => {
  const { state, lag, offset, sent, primaryRole, replicaRole, full } = await scene('healthy');
  assert.deepEqual([state, primaryRole, replicaRole, full], ['online', 'master', 'slave', true]);
  assert.ok(lag <= 1);
  assertSays(`첫 칸이 \`${primaryRole}\`면 프라이머리, \`${replicaRole}\`면 레플리카`, `\`state\`가 \`${state}\`이고 \`lag\`가 0이나 1이면 최근까지 응답했다`);
  assert.ok(offset > 0 && offset <= sent);
  assertSays('`master_repl_offset`과 `slave0`의 `offset`');
}));

test('원고의 계산: 30초를 견디는 버퍼', () => {
  const [, rate, seconds, total] = manuscript.match(/1초에 변경 (\d+)MiB가 생기고 (\d+)초쯤의 끊김을 견디려면 (\d+)MiB/).map(Number);
  assert.equal(rate * seconds, total);
});

// 쓰기 한 번마다 복제가 되거나 막히는 것을 무작위로 정한다. 남는 것은 막히기 전에 쓴 것뿐이어야 한다.
test('무작위로 막히는 때를 바꿔도, 승격한 서버에는 막히기 전의 쓰기만 앞에서부터 남는다', async () => {
  for (const cutAfter of [0, 3, 7]) {
    const { left, acked } = await withLab((scene) => scene('anyMoment', cutAfter, 10));
    assert.deepEqual([acked, left], [10, Array.from({ length: cutAfter }, (_, i) => `write:${i}`)]);
  }
});
