// 사용: node --test lab.test.mjs : 백업하고 지운 뒤 되살려 원고의 숫자를 다시 확인한다. 몇 분 걸린다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { connect, dataBytes, waitFor } from '../pg-common/pg.mjs';
import { blocks, chapter, code } from './chapter.mjs';
import { ARCHIVE, HOME, PORTS, asPostgres, delayedBy, psqlFile, removeRestored, restore, startArchiving, startWithSettings, verifyBackup } from './restore.mjs';
import * as s from './scenarios.mjs';

const { setup, output } = blocks.find((x) => x.experiment).experiment;
const restored = output.split('\n').slice(1).map((line) => line.split('\t').slice(1));
const n = (value) => value.toLocaleString('en-US');
const man = (value) => (value % 10_000 === 0 ? `${value / 10_000}만` : n(value));
const cells = ({ yesterday, today, all }) => [yesterday, today, all].map((value) => `${n(value)}건`);
const says = (part, text) => assert.ok(JSON.stringify(part).includes(text), `원고에 없음: ${text}`);

let server;
let db;
let built;
let peak = 0;
const begin = async (options) => {
  server = await startArchiving();
  db = await connect(server);
  built = await s.build(server, db, options);
};
before(() => begin());
after(() => {
  console.log('데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server?.stop();
});
const restoredCount = async (options) => {
  const { open, state, db: copy, log } = await restore(server, options);
  peak = Math.max(peak, dataBytes(server));
  const counts = open ? await s.count(copy) : null;
  copy?.close();
  return { open, state, counts, log };
};
const target = () => s.justBefore(built.xids[0]);

test('원고의 보관 설정을 붙인 서버가 켜지고, 두 줄로 나누면 켜지지 않는다', () => {
  const settings = code('WAL 보관 켜기');
  assert.deepEqual(startWithSettings(server, settings), { ok: true, command: '/opt/arch.sh %p %f' });
  assert.equal(startWithSettings(server, settings.replace(' %p', '\n %p')).ok, false);
});

test('멈출 지점에 따라 남는 주문이 다르다', async () => {
  const cases = [[{ archive: false }, 'open'], [{ settings: target() }, 'paused'], [{}, 'open']];
  const seen = [];
  for (const [i, [options, state]] of cases.entries()) {
    const result = await restoredCount(options);
    assert.equal(result.state, state);
    if (state === 'paused') assert.ok(result.log.includes(`recovery stopping before commit of transaction ${built.xids[0]}`));
    assert.deepEqual(cells(result.counts), restored[i]);
    seen.push(result.counts);
  }
  const [base, just, end] = seen;
  assert.deepEqual(base, built.inBackup);
  const between = n(just.yesterday - base.yesterday);
  for (const part of [chapter.situation, chapter.animation]) {
    for (const text of [`${n(base.yesterday)}건`, `${between}건`, `${man(just.yesterday)} 건`, `${n(end.today)}건`]) says(part, text);
  }
  for (const text of [`${n(base.all)}건일 때`, `${between}건을`, `${man(just.yesterday)} 건을`, `${n(end.today)}건을`]) says(setup, text);
  const places = blocks.find((x) => x.figure?.diagram.label === '지운 주문을 찾을 수 있는 곳').figure;
  for (const text of [`${n(base.yesterday)}건`, `${man(just.yesterday)} 건`]) says(places, text);
});

test('빠진 파일의 자리에 따라 되살릴 수 있는 곳이 다르다', async () => {
  const { yesterday, cleanup, today } = built.files;
  for (const missing of [yesterday, cleanup]) {
    const broken = await restoredCount({ settings: target(), missing });
    assert.equal(broken.open, false);
    assert.match(broken.log, /recovery ended before configured recovery target was reached/);
  }
  assert.equal(restored[3][0], '열리지 않음');
  const silent = await restoredCount({ missing: yesterday });
  says(chapter.sections, `**오류 없이 열렸고** 어제 주문은 ${n(silent.counts.yesterday)}건뿐`);
  assert.equal(silent.state, 'open', '목표가 없으면 쓰기까지 받는다');
  const excluded = await restoredCount({ settings: s.justBefore(built.lastGood), missing: cleanup });
  const included = await restoredCount({ settings: s.upTo(built.lastGood), missing: cleanup });
  assert.deepEqual([excluded.state, included.state], ['paused', 'paused']);
  const dropped = included.counts.yesterday - excluded.counts.yesterday;
  says(chapter.sections, `\`off\`로 두니 그 커밋의 ${n(dropped)}건이 빠졌고, \`on\`으로 바꾸니 ${man(included.counts.yesterday)} 건이 모두 있었습니다`);
  assert.equal((await restoredCount({ settings: target(), missing: today })).counts.yesterday, 30_000);
});

const deletesOn = async (table, xid) => {
  const node = (await db.value(`SELECT pg_relation_filepath('${table}')`)).split('/').at(-1);
  return Number(asPostgres(server, `pg_waldump -x ${xid} ${ARCHIVE}/${built.files.cleanup} | grep 'desc: DELETE' | grep -c '/${node} blk' || true`));
};

test('늦춘 서버는 멈추기를 요청하면 기다리던 커밋을 적용하지 않고 멈춘다', async () => {
  const seconds = Math.ceil((Date.now() - built.savedAt) / 1000) + 12;
  const { db: copy, state } = await restore(server, { settings: delayedBy(seconds), settled: ['not paused'] });
  assert.equal(state, 'not paused');
  await copy.query('SELECT pg_wal_replay_pause()');
  const pauseState = () => copy.value('SELECT pg_get_wal_replay_pause_state()');
  assert.equal(await pauseState(), 'pause requested', '다음 커밋의 때를 기다리는 동안');
  await waitFor(async () => (await pauseState()) === 'paused', '멈춤', 30_000);
  assert.deepEqual(await s.count(copy), built.inBackup, '늦추던 주문은 아직 보이지 않는다');
  copy.close();
  removeRestored(server);
});

test('본문의 pg_waldump로 삭제한 트랜잭션을 찾는다', async () => {
  const file = `${ARCHIVE}/${built.files.cleanup}`;
  assert.match(built.files.cleanup, /^[0-9A-F]{24}$/);
  const commits = asPostgres(server, `TZ=Asia/Seoul pg_waldump -r Transaction ${file}`);
  assert.match(commits, new RegExp(`tx: +${built.xids[0]},.*desc: COMMIT [-0-9]+ [.:0-9]+ KST`));
  const deleted = Number(asPostgres(server, `pg_waldump -x ${built.xids[0]} ${file} | grep -c 'desc: DELETE'`));
  assert.ok(deleted > 30_000);
  assert.equal(await deletesOn('orders', built.xids[0]), 30_000, '파일 이름으로 주문 테이블의 삭제를 가린다');
});

test('원고의 조각으로 지운 행만 옮기면 오늘 주문도 남는다', async () => {
  const { db: copy, state } = await restore(server, { settings: target() });
  assert.equal(state, 'paused', '멈춘 채 읽기만 받는다');
  await s.registerAgain(db);
  s.copyLost(server);
  copy.close();
  removeRestored(server);
  const uniqueShown = () => /UNIQUE.*\(order_no\)/.test(psqlFile(server, PORTS.primary, '\\pset tuples_only off\n\\d orders'));
  assert.equal(uniqueShown(), false);
  assert.deepEqual(await s.registerDuringInsert(server, db), { result: '00000', copies: 2 }, '제약이 없으면 둘 다 들어간다');
  await db.query('ALTER TABLE orders ADD CONSTRAINT order_no_unique UNIQUE (order_no)');
  assert.equal(uniqueShown(), true);
  assert.equal((await s.registerDuringInsert(server, db)).result, '23505', '제약이 있으면 실패한다');
  await db.query('ALTER TABLE orders DROP CONSTRAINT order_no_unique');
  const before = Number(await db.value('SELECT count(*) FROM orders'));
  await s.insertLost(db);
  const moved = Number(await db.value('SELECT count(*) FROM orders')) - before;
  says(chapter.sections[2], `${n(moved)}건을 넣어`);
  says(chapter.sections[4], `${n(moved)}건을 옮겼습니다`);
  assert.equal(await db.value('SELECT string_agg(id::text, chr(44) ORDER BY id) FROM clash'), s.CLASHING.join());
  for (const { id, no, item } of s.REGISTERED) {
    assert.equal(await db.value(`SELECT string_agg(id::text, chr(44)) FROM orders WHERE order_no = '${no}'`), String(id));
    assert.equal(await db.value(`SELECT string_agg(id::text, chr(44)) FROM order_item WHERE order_id = ${id}`), String(item));
  }
  const { yesterday, today, all, items } = await s.count(db);
  assert.equal(items, yesterday);
  says(chapter.sections, `어제 주문 ${n(yesterday)}건, 오늘 주문 ${n(today)}건, 전체 ${n(all)}건`);
});

test('pg_verifybackup은 한 바이트가 바뀐 것도 찾는다', async () => {
  assert.equal(verifyBackup(server).ok, true);
  const path = await db.value("SELECT pg_relation_filepath('orders')");
  asPostgres(server, `cp -a ${HOME}/base ${HOME}/bad && printf X | dd of=${HOME}/bad/${path} bs=1 seek=100000 conv=notrunc`);
  const bad = verifyBackup(server, 'bad');
  asPostgres(server, `rm -rf ${HOME}/bad`);
  assert.equal(bad.ok, false);
  assert.match(bad.output, /checksum mismatch/);
});

test('보관이 실패해도 저장은 되고 기다리는 파일이 쌓인다', async () => {
  const { failed, waiting } = await s.breakArchiving(server, db);
  assert.ok(failed > 0);
  says(chapter.sections, `${waiting}개 쌓였습니다`);
});

test('두 삭제가 따로 커밋됐으면 먼저 커밋한 쪽이 목표다', async () => {
  server.stop();
  await begin({ separately: true });
  const [items, orders] = built.xids;
  assert.equal(await deletesOn('orders', items), 0, '주문 테이블만 보면 먼저 커밋한 삭제를 놓친다');
  assert.ok(await deletesOn('order_item', items) > 30_000);
  assert.equal(await deletesOn('orders', orders), 30_000);
  const early = await restoredCount({ settings: s.justBefore(items) });
  assert.deepEqual([early.counts.yesterday, early.counts.items], [30_000, 30_000]);
  const late = await restoredCount({ settings: s.justBefore(orders) });
  assert.deepEqual([late.counts.yesterday, late.counts.items], [30_000, 0]);
});

test('원고의 어림 계산', () => {
  const text = JSON.stringify(chapter.sections);
  const [, size, speed, download] = text.match(/백업 (\d+)GB를 초당 (\d+)MB로 받으면 약 (\d+)분/).map(Number);
  assert.equal(Math.round((size * 1000) / speed / 60), download);
  const [, wal, replaySpeed, replay] = text.match(/하루 WAL이 (\d+)GB라면 초당 (\d+)MB로 받아 와 적용해 약 (\d+)분/).map(Number);
  assert.equal(Math.round((wal * 1000) / replaySpeed / 60), replay);
  says(chapter.sections, `하루에 많게는 약 ${Math.round((24 * 60 * 16 * 1024 * 1024) / 1e9)}GB`);
});
