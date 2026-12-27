// 사용: node --test lab.test.mjs : 서버 둘을 띄워 원고의 숫자를 다시 확인한다. 몇 분 걸린다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { waitFor } from '../pg-common/pg.mjs';
import { SETTINGS, startPair } from './pair.mjs';
import * as s from './scenarios.mjs';

const chapter = JSON.parse(readFileSync(new URL('../../content/postgresql/10-replication.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const [late, promoted] = blocks.filter((x) => x.experiment)
  .map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t').slice(1).map((v) => Number(v.replace(/[^\d.]/g, '')))));
const code = (title) => blocks.find((x) => x.code?.title === title).code.source;
const figure = (label) => blocks.find((x) => x.figure?.diagram.label.startsWith(label)).figure;
const slotFigure = figure('레플리카가 멈춘 동안');
const slotStates = slotFigure.diagram.states;
const says = (part, text) => assert.ok(JSON.stringify(part).includes(text), `원고에 없음: ${text}`);
const near = (actual, written, slack) => assert.ok(Math.abs(actual - written) <= slack, `${actual}은 원고의 ${written}과 다름`);

const withPair = async (options, work) => {
  const pair = await startPair(options);
  try { await work(pair); } finally { pair.stop(); }
};
const sameSlots = (seen, { rows }) => seen.forEach(({ wal }, i) => near(wal, rows[i].value, 5));

test('적용하기 전에는 보이지 않고, 기다린 단계에 따라 달라진다', () => withPair({}, async (pair) => {
  const { during, after } = await s.lateRead(pair, 100_000);
  assert.deepEqual([during.primary, during.replica, during.unsent, during.unsaved], [late[0][0], late[0][1], 0, 0]);
  near(during.unapplied / 1000, late[0][2], late[0][2] * 0.1);
  assert.deepEqual([after.primary, after.replica, after.unapplied], late[1]);
  // 한가할 때도 서버가 스스로 WAL을 남겨 잠깐 0이 아닐 수 있다.
  await waitFor(async () => {
    const [row] = await pair.admin.query(code('어느 구간에서 밀렸는지 보기'));
    return row.slice(1).join() === 'streaming,async,0,0,0';
  }, '본문의 쿼리에서 밀린 바이트가 모두 0');

  assert.equal((await s.commitWhilePaused(pair, 'remote_apply', 200_000)).answered, true, '기다릴 이름이 없으면 바로 답한다');
  const wait = await s.readAfterWaiting(pair, 210_000);
  assert.deepEqual(wait, { early: 'timeout', seenEarly: 0, late: 'success', seenLate: 1 });

  await s.setSynchronous(pair, '*');
  const levels = {};
  for (const [i, level] of ['local', 'on', 'remote_apply'].entries()) levels[level] = await s.commitWhilePaused(pair, level, 300_000 + i * 1000);
  assert.deepEqual([levels.local.answered, levels.on.answered, levels.on.visible], [true, true, 0]);
  assert.deepEqual([levels.remote_apply.answered, levels.remote_apply.waiting, levels.remote_apply.visibleAfter], [false, 'SyncRep', 1]);
  says(chapter.sections, '`wait_event`는 `SyncRep`이었습니다');

  await s.setSynchronous(pair, '');
  sameSlots(await s.stoppedReplica(pair), slotStates[0]);
}));

test('커밋을 나누는 것이 아니라 사이에 쉬는 것이 주문 앞의 WAL을 줄인다', () => withPair({}, async (pair) => {
  const cases = [{ commits: 1, rest: false }, { commits: 10, rest: false }, { commits: 10, rest: true }];
  const { rows } = figure('배치 바로 뒤에').diagram;
  for (const [i, options] of cases.entries()) {
    const { ahead, visible } = await s.walAheadOfOrder(pair, { ...options, id: 220_000 + i * 1000 });
    near(ahead / 1e6, rows[i].value, 0.1);
    assert.equal(visible, 1);
  }
  assert.equal(await s.orderDuringBatch(pair, 250_000), 1, '커밋하지 않은 배치가 있어도 먼저 커밋한 주문은 보인다');
}));

const CAP = '128MB';
test('상한을 넘은 슬롯은 버리고 WAL을 치운다', () => withPair({ settings: { max_slot_wal_keep_size: CAP } }, async (pair) => {
  says(slotFigure, `max_wal_size는 ${SETTINGS.max_wal_size}입니다`);
  assert.equal(slotStates[1].label, `상한 ${CAP}`);
  const seen = await s.stoppedReplica(pair);
  sameSlots(seen, slotStates[1]);
  assert.equal(seen.at(-1).status, 'lost');
}));

const failovers = [
  ['비동기, 연결이 끊김', '', { cut: true }],
  ['저장을 확인, 연결이 끊김', '*', { cut: true }],
  ['저장을 확인, 적용만 밀림', '*', { cut: false }],
];
for (const [i, [name, names, options]] of failovers.entries()) {
  test(`승격: ${name}`, () => withPair({}, async (pair) => {
    if (names) await s.setSynchronous(pair, names);
    if (!options.cut) await s.stopApplying(pair);
    const { answered, waiting, seenBefore, kept } = await s.failover(pair, options);
    assert.deepEqual([answered, seenBefore, kept], promoted[i]);
    assert.equal(waiting, answered ? '' : 'SyncRep');
  }));
}

test('비동기라도 연결이 살아 있으면 남기도 한다', () => withPair({}, async (pair) => {
  const { answered, kept } = await s.failover(pair, { cut: false });
  assert.equal(kept, answered);
  says(chapter.sections, `연결이 살아 있을 때 강제 종료하니 ${kept}건이 모두 남았습니다`);
}));

test('잃은 주문 수는 적힌 자리마다 실험의 첫 줄과 같다', () => {
  const lost = promoted[0][0];
  const written = (text, pattern) => [...text.matchAll(pattern)].map(([, count]) => Number(count));
  const { story, facts } = chapter.situation;
  const { setup } = blocks.filter((x) => x.experiment)[1].experiment;
  assert.deepEqual(written(story[2], /주문 (\d+)건/g), [lost], '상황 설명');
  assert.deepEqual(written(facts.at(-1).value, /주문 (\d+)건/g), [lost], '상황 요약');
  assert.deepEqual(written(setup, /주문 (\d+)건/g), [lost], '승격 실험');
  assert.deepEqual(written(JSON.stringify(chapter.sections), /(?:사라진|그) (\d+)건/g), [lost, lost, lost, lost], '본문, 카드, 회고');
});

test('막대에 적은 값은 막대의 길이와 같다', () => {
  const rows = blocks.filter((x) => x.figure?.diagram.type === 'bars').flatMap(({ figure: { diagram } }) => diagram.rows ?? diagram.states.flatMap((state) => state.rows));
  assert.equal(rows.length, 13);
  rows.forEach((row) => assert.equal(Number.parseFloat(row.display), row.value, row.label));
});

test('원고의 어림 계산', () => {
  says(chapter.sections, `시간당 WAL이 5GB이고 두 시간은 기다려 주려면 ${5 * 2}GB`);
});
