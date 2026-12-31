// 원고의 표, 그림, 순서를 읽어 다섯 버전의 서버와 견준다. 제품을 함께 쓰므로 LAB_PRODUCT는 보지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../redis-common/manuscript.mjs';
import { alone, pair, passFile } from './labs.mjs';

const book = openChapter('redis/18-migration');
const manuscript = JSON.stringify(book.chapter);
const says = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(JSON.stringify(phrase).slice(1, -1)), `원고에 없음: ${phrase}`));
const NEW = 'Valkey 9.2';
const REFUSED = /Can't handle RDB format version|Wrong signature|Fatal error loading|Bad file format|Error reading the RDB/;
const textOf = (cell) => cell.text ?? cell;
const fileResult = (result) => {
  if (result.same) return '읽음';
  assert.match(result.refused ?? '', REFUSED);
  return '거절';
};
const linkResult = (result) => {
  if (!result.linked) {
    assert.match(result.logs, /Can't handle RDB format version|Can't store key .* in RDB version/);
    return '거절';
  }
  assert.deepEqual([result.same, result.late], [true, 'yes']);
  return '이어받음';
};

test('표: 기본값, 진단 명령, 버전을 알려 주는 줄', async () => {
  const { columns, rows } = book.figureOf('설정하지 않은 항목은 무엇이 다를까?');
  const rowOf = ({ settings, known }) => [
    settings['lazyfree-lazy-user-del'] === 'yes' ? '뒤에서' : '그 자리',
    `${settings['repl-backlog-size'] / 1024 ** 2}MiB`,
    settings['maxmemory-policy'],
    known.HOTKEYS ? '있음' : '없음', known.COMMANDLOG ? '있음' : '없음',
  ];
  const seen = {};
  for (const [i, version] of columns.entries()) {
    seen[version] = await alone(version, 'defaults');
    assert.deepEqual(rows.map(({ cells }) => textOf(cells[i])), rowOf(seen[version]), version);
    assert.deepEqual([seen[version].settings['aof-use-rdb-preamble'], seen[version].settings['repl-diskless-sync']], ['yes', 'yes']);
  }
  const { redis, valkey, name } = seen[NEW];
  assert.deepEqual([redis, valkey, name], ['7.2.4', '9.2.2', 'valkey']);
  assert.ok(book.codeOf('제품과 버전 확인하기').endsWith(`# redis_version:${redis}\n# server_name:${name}\n# valkey_version:${valkey}`));
  const known = (version) => Object.entries(seen[version].known).filter(([, ok]) => ok).map(([command]) => command).sort();
  assert.deepEqual(known('Redis 7.2'), []);
  assert.deepEqual(known('Redis 8.12'), ['DELEX', 'HEXPIRE', 'HOTKEYS', 'INCREX', 'SET … IFEQ']);
  assert.deepEqual(known(NEW), ['COMMANDLOG', ...known('Redis 8.12')]);
});

test('표: 네 서버의 데이터를 Valkey 9.2가 받는다', async () => {
  for (const [from, rdb, aof, copy] of book.experimentRows(0)) {
    assert.equal(fileResult(await passFile(from, NEW, 'rdb')), rdb, `${from} RDB`);
    assert.equal(fileResult(await passFile(from, NEW, 'aof')), aof, `${from} AOF`);
    assert.equal(linkResult(await pair(from, NEW, 'attach')), copy, `${from} 복제`);
  }
});

test('표: Valkey 9.2의 데이터를 옛 서버로 되돌린다', async () => {
  for (const [to, rdb, copy, afterNew] of book.experimentRows(1)) {
    assert.equal(fileResult(await passFile(NEW, to, 'rdb')), rdb, `${to} RDB`);
    assert.equal(linkResult(await pair(NEW, to, 'attach')), copy, `${to} 복제`);
    assert.equal(linkResult(await pair(NEW, to, 'attach', 'new')), afterNew, `${to} 새 기능 뒤 복제`);
  }
});

test('전체를 명령으로 적은 AOF, 모르는 번호도 읽어 보는 설정', async () => {
  assert.equal(fileResult(await passFile('Redis 7.4', NEW, 'commands')), '읽음');
  assert.equal(fileResult(await passFile(NEW, 'Redis 7.2', 'commands')), '읽음');
  const unknown = await passFile(NEW, 'Redis 7.2', 'commands', { scene: 'write new' });
  assert.match(unknown.refused, /Unknown command 'HSETEX'|unknown command/i);
  await assert.rejects(passFile('Redis 8.12', NEW, 'commands'), /aof-use-rdb-preamble/);
  const relaxed = { extra: { 'rdb-version-check': 'relaxed' } };
  assert.equal(fileResult(await passFile('Redis 8.12', NEW, 'rdb', relaxed)), '읽음');
  assert.equal(fileResult(await passFile(NEW, 'Valkey 8.1', 'rdb', relaxed)), '읽음');
  const newType = await passFile(NEW, 'Valkey 8.1', 'rdb', { ...relaxed, scene: 'write new' });
  assert.match(newType.refused, /Unknown RDB encoding type/);
  says('Redis 8.12의 파일도 읽혔습니다', '모르는 자료형을 만나면 그때 멈춥니다');
});

test('넘기기: 옛 서버로 간 쓰기는 READONLY, 새 명령은 조용히 빠지고, 되돌아온 서버에 옮긴 뒤의 쓰기가 있다', async () => {
  for (const old of ['Redis 7.2', 'Valkey 8.1']) {
    const { stray, strayOnNew, lost, back } = await pair(old, NEW, 'handOver');
    assert.match(stray, /^READONLY/, old);
    assert.equal(strayOnNew, null);
    assert.deepEqual([lost.link, lost.cart, lost.onNew], ['up', 0, 1]);
    assert.ok(lost.odd >= 1, `${old}의 오류 수 ${lost.odd}`);
    assert.deepEqual([back.session, back.cart, back.after, back.end], ['user7', { 42: '2' }, 'yes', 'yes']);
  }
  const code = book.codeOf('새 서버로 이어받고 넘기기');
  ['REPLICAOF old.cache.internal 6379', 'CLIENT PAUSE 30000 WRITE', 'master_repl_offset', 'slave_repl_offset', 'REPLICAOF NO ONE', 'REPLICAOF new.cache.internal 6379'].reduce((from, line) => {
    const found = code.indexOf(line, from);
    assert.ok(found >= 0, line);
    return found;
  }, 0);
  says('**그 장바구니만 조용히 빠졌습니다.**', '`unexpected_error_replies`');
});

test('새 서버가 모르는 명령을 옛 서버의 기록에서 찾는다', async () => {
  const { none, found } = await pair(NEW, 'Redis 7.2', 'unknown');
  assert.deepEqual([none, found], [[], ['hsetex']]);
  says('`SET … IFEQ`처럼 나중에 생긴 옵션은 잡지 못합니다');
});
