// 원고의 그림, 표, 문장에 적힌 재시작과 저장의 결과를 읽어 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { openChapter } from '../redis-common/manuscript.mjs';
import { big, fileSize, five, four, handOver, one, removeFile, run, startAgain, stopWithin, withLab } from './labs.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/08-persistence');
const manuscript = JSON.stringify(book.chapter);
const says = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(JSON.stringify(phrase).slice(1, -1)), `원고에 없음: ${phrase}`));
const textOf = (cell) => cell.text ?? cell;
const tableOf = (index) => book.chapter.sections.flatMap(({ blocks }) => blocks).filter(({ experiment }) => experiment)[index].experiment.output.split('\n').map((line) => line.split('\t'));
// 원고의 명령 조각에서 설명을 떼고 한 줄씩 꺼낸다.
const commandsOf = (title) => book.codeOf(title).split('\n').map((line) => line.replace(/\s*#.*$/, '').trim()).filter(Boolean).map((line) => line.split(' '));
const infoOf = (text) => Object.fromEntries(text.split('\n').filter((line) => line.includes(':')).map((line) => line.trim().split(':')));
const CART = 'cart:{user42}';

const peaks = [];
const inLab = (options, use) => withLab(options, async (lab) => {
  const result = await use(lab);
  peaks.push(...lab.servers.map((_, i) => lab.memoryPeakMiB(i + 1)));
  return result;
});
after(() => console.log('서버의 최대 메모리(MiB)', Math.max(...peaks)));

const SETTINGS = { basic: ['기본 설정', '3600 1 300 100 60 10000', 'no'], off: ['저장 끔', '', 'no'], aof: ['AOF만', '', 'yes'], both: ['둘 다', '3600 1 300 100 60 10000', 'yes'] };
test('그림: 저장 설정 넷과 종료 방법 둘에서 재시작한 뒤 남는 것', async () => {
  const { columns, states } = book.figureOf('저장 설정과 종료 방법을 바꾸면 무엇이 남을까?');
  assert.deepEqual(columns, ['먼저 담은 7번', '나중에 담은 9번']);
  assert.deepEqual(states.map(({ id, label }) => [id, label]), Object.entries(SETTINGS).map(([id, [label]]) => [id, label]));
  for (const [row, action] of [['정상 종료', 'shutdown'], ['강제 종료', 'kill']]) {
    const found = await inLab(four(product), (lab) => run(lab, 'restart', action, 4));
    for (const [i, { id, rows }] of states.entries()) {
      const { save, aof, left } = found[i];
      assert.deepEqual([save, aof], SETTINGS[id].slice(1));
      const drawn = rows.find(({ label }) => label === row).cells.map(textOf);
      assert.deepEqual(['7', '9'].map((field) => (left.includes(field) ? '남음' : '사라짐')), drawn, `${id} ${row}`);
    }
  }
  says('마지막 저장 뒤 **한 시간이 지나고 1번 이상, 5분이 지나고 100번 이상, 1분이 지나고 10,000번 이상** 바뀌었을 때');
});

test('저장이 끝나기 전에 강제로 끝내면 정상 종료도 마지막 저장 뒤를 잃는다', async () => {
  const leftAfter = (seconds) => inLab(one(product, { save: undefined }), async (lab) => {
    await run(lab, 'slowSave');
    stopWithin(lab, seconds);
    const clean = lab.logs().includes('ready to exit');
    startAgain(lab);
    return { clean, left: Object.keys((await run(lab, 'read')).left) };
  });
  assert.deepEqual(await leftAfter(1), { clean: false, left: ['7'] });
  assert.deepEqual(await leftAfter(20), { clean: true, left: ['7', '9'] });
  says('**저장이 끝날 때까지 기다려 줘야 합니다.**');
});

test('표: 저장하는 동안 고친 페이지만큼 메모리가 복사된다', async () => {
  const [header, ...rows] = tableOf(0);
  assert.deepEqual(header, ['저장하는 동안 한 일', '명령', '복사된 메모리']);
  const copied = await inLab(big(product), async (lab) => {
    assert.equal((await run(lab, 'fill')).keys, 60_000);
    const result = {};
    for (const kind of ['read', 'one', 'many', 'all', 'rewrite']) result[kind] = await run(lab, 'copied', kind);
    return result;
  });
  console.log('복사된 메모리', JSON.stringify(copied));
  Object.values(copied).forEach(({ during, status }) => assert.deepEqual([during, status], [true, 'ok']));
  Object.values(copied).forEach(({ copied: bytes }, i) => {
    const written = Number.parseFloat(rows[i][2]) * 1e6;
    assert.ok(bytes > written * 0.5 && bytes < written * 1.5, `${rows[i][0]}: 잰 값 ${bytes}`);
  });
});

test('표: 재시작할 때 읽는 파일', async () => {
  const cartOf = ({ left }) => (Object.keys(left).length ? `장바구니에 ${Object.keys(left).join(', ')}번` : '장바구니 비어 있음');
  const [stale, removed] = await inLab(one(product, {}), async (lab) => {
    const found = await run(lab, 'oldFile');
    assert.deepEqual([found.save, found[43]], ['', null]);
    assert.ok(fileSize(lab) > 0);
    removeFile(lab);
    lab.act('shutdown');
    startAgain(lab);
    await run(lab, 'read');
    return [found[42], lab.cli(['DBSIZE'])];
  });
  const onlyInFile = await handOver(product, 'write', { save: undefined }, { appendonly: 'yes' });
  const whileRunning = await handOver(product, 'turnOn', { save: undefined }, { appendonly: 'yes' });
  assert.deepEqual([onlyInFile.aof, whileRunning.aof], ['yes', 'yes']);
  assert.deepEqual(tableOf(1), [['재시작하기 전', '재시작한 뒤'],
    ['저장 끔, 옛 파일 있음', `가격 ${Number(stale).toLocaleString('en-US')}원`],
    ['저장 끔, 옛 파일 지움', removed === '0' ? '비어 있음' : '남음'],
    ['파일에만 AOF 켬으로 적음', cartOf(onlyInFile)], ['실행 중에 AOF를 켬', cartOf(whileRunning)]]);
});

test('첫 저장 전의 강제 종료, SHUTDOWN NOSAVE, 저장할 자리가 모자랄 때, AOF', async () => {
  await inLab(five(product), async (lab) => {
    assert.deepEqual(await run(lab, 'neverSaved'), { killed: 0, nosave: 0 });
    const rdb = await run(lab, 'diskFull');
    assert.equal(rdb.status, 'err');
    [rdb.write, rdb.remove].forEach(({ ok, message }) => { assert.equal(ok, false); assert.match(message, /^MISCONF/); });
    assert.deepEqual([rdb.read.ok, rdb.still, rdb.saved, rdb.after], [true, false, 'ok', true]);
    const aof = await run(lab, 'aofFull');
    assert.match(aof.failed.message, /^MISCONF/);
    assert.deepEqual([aof.read, aof.status], [true, 'err']);
    const { before, size, status, value, answered, left, fsync } = await run(lab, 'aof');
    console.log('AOF의 크기', before, size, '답을 받은 수', answered, '남은 수', left);
    assert.deepEqual([status, value, fsync], ['ok', '-100000', 'everysec']);
    // everysec에서는 답한 명령이 아직 서버의 버퍼에 있을 수 있어 모두 남는다고 보장하지 않는다.
    assert.ok(left > 0);
    assert.equal(`${(before / 1e6).toFixed(1)}MB`, book.text.match(/10만 번 줄였더니 파일이 ([\d.]+MB)가/)[1]);
    assert.ok(size > 70 && size < 150);
    says('다시 쓴 뒤에는 100바이트쯤');
  });
});

test('파일을 읽는 동안에는 LOADING으로 답한다', async () => {
  await inLab(big(product), async (lab) => {
    await run(lab, 'fill');
    const { replies, keys } = await run(lab, 'loading');
    assert.ok(replies.some((reply) => reply.startsWith('-LOADING')), replies.join(' / '));
    assert.ok(!replies.includes('$-1'));
    assert.equal(keys, 60_000);
  });
});

test('진단 명령과 서버의 기록', async () => {
  await inLab(one(product, { save: undefined }), async (lab) => {
    const answers = commandsOf('저장 상태 보기').map((command) => lab.cli(command));
    ['uptime_in_seconds', 'rdb_last_bgsave_status', 'rdb_changes_since_last_save', 'rdb_last_save_time', 'rdb_saves', 'rdb_last_cow_size', 'latest_fork_usec'].forEach((name) => assert.ok(name in infoOf(answers.join('\n')), name));
    await run(lab, 'write');
    lab.act('shutdown');
    startAgain(lab);
    await run(lab, 'read');
    assert.match(lab.logs(), /DB saved on disk[\s\S]*ready to exit[\s\S]*DB loaded from disk/);
  });
  await inLab(one(product, { appendonly: 'yes' }), async (lab) => {
    await run(lab, 'write');
    lab.act('kill');
    startAgain(lab);
    await run(lab, 'read');
    assert.match(lab.logs(), /DB loaded from append only file/);
    assert.doesNotMatch(lab.logs(), /ready to exit/);
  });
});
