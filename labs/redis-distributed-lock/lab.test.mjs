// 원고의 코드, 결과 표, 그림을 읽어 견준다. LAB_PRODUCT=redis로 다른 제품을 고른다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const NAME = 'node-redis-distributed-lock';
const DB = `${NAME}-db`;
const book = openChapter('redis/14-distributed-lock');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let [lab, db] = [];
const scene = (name, ...args) => lab.run('redis-distributed-lock/scenes.mjs', name, DB, ...args);
const isReady = () => { try { return docker('exec', db, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtc', 'SELECT 1') === '1'; } catch { return false; } };

before(async () => {
  lab = await startLab({ name: NAME, product: process.env.LAB_PRODUCT, memory: 64, appMemory: 160, lifetime: 280 });
  db = docker('run', '-d', '--rm', '--name', DB, '--network', lab.network, '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '200', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
    'postgres:19.0-trixie', 'timeout', '280', 'docker-entrypoint.sh', 'postgres', '-c', 'shared_buffers=64MB');
  for (let i = 0; i < 150 && !isReady(); i += 1) await sleep(200);
  assert.ok(isReady(), 'DB가 준비되지 않음');
});
after(() => {
  try {
    if (lab) assert.deepEqual(lab.oomKilled(), []);
  } finally {
    if (db) docker('rm', '-f', '-v', db);
    lab?.stop();
  }
});

test('실험: 멈춘 곳과 저장하는 방법마다 더해진 횟수', async () => {
  const labels = { none: '확인 없이 저장', checkLock: '저장 전에 락 확인', number: '번호를 따로 받아 비교', claim: '조건부 UPDATE로 맡기' };
  const rows = [];
  for (const [name, label] of Object.entries(labels)) {
    const [late, early] = [await scene('settle', name, 'beforeSave'), await scene('settle', name, 'beforeWork')];
    assert.deepEqual([late.released, early.released], [0, 0], '락은 이미 A의 것이 아니다');
    rows.push([label, `${late.times}번`, `${early.times}번`]);
  }
  assert.deepEqual(book.experimentRows(0), rows);
});

test('평소에는 다음 서버가 이미 끝난 것을 보고 마친다', async () => {
  for (const name of ['none', 'claim']) assert.deepEqual(await scene('usual', name), { times: 1 });
});

test('락 없이 함께 맡아도 저장은 한 번이고, 끝난 정산은 맡지 못한다', async () => {
  for (const count of [2, 4]) assert.deepEqual(await scene('together', count), { times: 1, saved: 1, again: null });
  for (const why of ['refused', 'missing']) assert.deepEqual(await scene('half', why), { ok: false, done: null }, why);
});

test('견주지 않고 지우면 남의 락이 사라지고, 견주면 남는다', async () => {
  assert.deepEqual(await scene('release', 'del'), { ttl: 30, answer: 1, thirdGot: true, own: 0 });
  for (const how of ['script', 'delex']) assert.deepEqual(await scene('release', how), { ttl: 30, answer: 0, thirdGot: false, own: 1 }, how);
});

test('만료가 없으면 쥔 서버가 사라져도 남는다. 진단 명령의 값', async () => {
  assert.deepEqual(await scene('forever'), { got: null, ttl: -1 });
  const [get, ttl] = book.codeOf('락의 주인과 남은 시간 보기').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(' '));
  assert.deepEqual([lab.cli(get), lab.cli(ttl)], ['a', '-1']);
  lab.cli(['DEL', get[1]]);
  assert.equal(lab.cli(ttl), '-2');
});

test('만료를 늘리는 타이머는 이벤트 루프가 막히면 함께 멈춘다', async () => {
  assert.deepEqual(await scene('extend', 'no'), { kept: true, alive: true });
  assert.deepEqual(await scene('extend', 'yes'), { kept: false, alive: false });
});
