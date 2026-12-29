// 원고의 코드, 결과 표, 그림을 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { evaluate, openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/09-stale-values');
let lab;
const scene = (...args) => lab.run('redis-stale-values/scenes.mjs', ...args);
const won = (price) => price.toLocaleString('en');
const headerOf = (index) => book.chapter.sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.output.split('\n')[0].split('\t');
const readingOf = (index) => book.chapter.sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.reading;
const cellsOf = (answers, state) => {
  const diagram = book.figureOf(answers);
  const rows = state ? diagram.states.find(({ id }) => id === state).rows : diagram.rows;
  return Object.fromEntries(rows.map((row) => [row.label, row.cells.map((cell) => cell.text ?? cell)]));
};

before(async () => { lab = await startLab({ name: 'node-redis-stale-values', product: process.env.LAB_PRODUCT }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('네 방법을 세 순서로 겹친 결과가 표와 같다', async () => {
  const price = async (method, order) => {
    const result = await scene('order', method, order);
    assert.equal(result.db, 10_000);
    return won(result.price);
  };
  const row = async (label, method) => [label, await price(method, 'fillFirst'), await price(method, 'fillLast'), await price(method, 'writerDies')];
  const twice = await row('한 번 더 지우기', 'twice');
  twice[2] = `${await price('twice', 'fillBetween')}, 늦으면 ${await price('twice', 'fillAfterBoth')}`;
  assert.deepEqual(headerOf(0), ['방법', '① 뒤에 고침', '② 먼저 고침', '③ 못 고침']);
  const rows = [await row('지우기만', 'delete'), twice, await row('버전 견주기', 'version'), await row('표식', 'marker')];
  assert.deepEqual(book.experimentRows(0), rows);
  const blocked = rows.filter(([, first, last]) => first === '10,000' && last === '10,000').map(([label]) => label.split(' ')[0]);
  assert.ok(readingOf(0).includes(`늦은 채우기를 막은 것은 ${blocked.join('과 ')}입니다`));
});

test('조건을 하나씩 바꾼 결과가 표와 같다', async () => {
  const [gone, rechecked] = [await scene('versionGone', 'never'), await scene('versionGone', 'until')];
  const [expired, same, late, early] = [await scene('markerExpired', 'true'), await scene('markers', 'same'), await scene('markAfterRead'), await scene('beforeCommit', 'marker')];
  assert.deepEqual([expired.left, same.afterA, late.filled, early.during], [0, 12_000, 1, 12_000]);
  assert.deepEqual(headerOf(1), ['바꾼 조건', '옛 값 채우기', '다음 조회']);
  assert.deepEqual(book.experimentRows(1), [
    ['버전: 캐시의 새 버전이 지워짐', '들어감', won(gone.price)],
    ['버전: 지워졌지만 DB를 다시 읽음', '들어갔다 바뀜', won(rechecked.price)],
    ['표식: 먼저 만료됨', '거절', won(expired.price)],
    ['표식: 모두 같은 글자', '들어감', won(same.price)],
    ['표식: DB를 읽은 뒤에 남김', '들어감', won(late.price)],
    ['표식: 커밋 전에 키를 지움', '들어감', won(early.price)],
  ]);
  assert.equal(gone.price, 12_000);
  assert.ok(readingOf(1).includes('버전은 사라지면 옛 값이 들어가고, 표식은 사라지면 채우기가 실패합니다'));
});

test('시도마다 다른 표식이면 A는 거절되고 C만 채운다', async () => {
  assert.deepEqual(await scene('markers', 'unique'), { afterA: 'marker', price: 10_000 });
});

test('커밋 전에 지우면 멈춘 조회가 없어도 옛 값이 남는다', async () => {
  assert.deepEqual(await scene('beforeCommit', 'delete'), { deleted: 0, during: 12_000, price: 12_000, db: 10_000 });
});

test('두 저장의 도착 순서가 뒤바뀌면 그냥 쓰기는 옛 값, 버전은 새 값이 남는다', async () => {
  assert.deepEqual(await scene('swappedWrites'), { blind: 10_000, accepted: [1, 0, 0], ttl: 600, kept: 11_000 });
});

test('버전: 새 버전이 사라진 뒤 늦은 저장이 도착하면, 저장도 다시 확인해야 새 값이 남는다', async () => {
  assert.deepEqual(await scene('lateWriter', 'never'), { price: 10_000, db: 11_000 });
  assert.deepEqual(await scene('lateWriter', 'until'), { price: 11_000, db: 11_000 });
  assert.deepEqual(await scene('versionReaderDies'), { price: 12_000 });
  assert.match((await scene('oldTypeKey')).message, /WRONGTYPE/);
  assert.deepEqual(await scene('versionGivesUp', 'changing'), { reads: 5, left: 0 });
  assert.deepEqual(await scene('versionGivesUp', 'deleted'), { reads: 1, left: 0 });
  assert.match(book.text, /다섯 번 안에 같아지지 않거나 행이 지워졌으면 캐시를 비웁니다/);
});

test('조회 둘과 저장 둘을 무작위로 섞고 키가 사라져도, 표식과 양쪽 다시 확인은 옛 값을 남기지 않는다', { timeout: 600_000 }, async () => {
  const total = async (name, gone, times) => {
    let sum = 0;
    for (let seed = 1; seed <= times; seed += 1) sum += await scene('shuffle', name, 500, seed, gone);
    return sum;
  };
  const seen = {
    delete: await total('delete', 0, 2), marker: await total('marker', 2, 8), versionKept: await total('versionOnly', 0, 4),
    versionOnly: await total('versionOnly', 2, 4), versionReader: await total('versionReader', 2, 8), versionOnce: await total('versionOnce', 2, 8), versionBoth: await total('versionBoth', 2, 8),
  };
  console.log('무작위로 섞은 결과', JSON.stringify(seen));
  assert.deepEqual([seen.marker, seen.versionKept, seen.versionBoth], [0, 0, 0]);
  assert.ok(seen.delete > 0 && seen.versionOnly > 0 && seen.versionReader > 0);
});

test('DB에서 찾은 상품과 캐시에서 찾은 상품은 필드와 자료형이 같다', async () => {
  for (const kind of ['plain', 'marked']) {
    const { first, second, types, reads, missing } = await scene('shapes', kind);
    assert.deepEqual(first, second);
    assert.deepEqual([types, reads, missing], [['string', 'string'], 3, [null, null]]);
  }
});

test('배포: 옛 코드가 늦게 넣은 값은 10분 남고, SCAN으로 지우면 새 값이다', async () => {
  const { during, ttl, swept } = await scene('rollout');
  assert.deepEqual([during, swept], [12_000, 10_000]);
  assert.ok(ttl > 590);
  assert.match(book.text, /옛 TTL이 10분이면 배포가 끝나고 10분 뒤/);
});

test('먼저 잡은 스냅샷에서 읽으면 표식을 써도 옛 값이 들어간다', async () => {
  assert.deepEqual(await scene('snapshotRead'), { price: 12_000 });
});

test('표식이 만료되거나 주인이 사라져도 조회는 답하고, 만료 뒤에 다시 채운다', async () => {
  // 표식이 사라진 조회는 저장하지 못해도 이미 읽은 옛 값으로 답한다.
  assert.equal((await scene('markerExpired', 'true')).answered, 12_000);
  assert.match(book.text, /표식이 사라진 조회도 캐시에 넣지 못할 뿐, 이미 읽은 옛 가격으로 답합니다/);
  assert.deepEqual(await scene('markerExpired', 'false'), { answered: 12_000, left: 0, price: 12_000 });
  assert.deepEqual(await scene('markerOwnerDies'), { prices: [12_000], during: 5, after: 1 });
  assert.deepEqual(await scene('shortMarker'), { reads: 3, keys: 0 });
});

test('원고의 상한: 표식의 만료와 값의 만료를 더한 60초', async () => {
  const { mark, markTtl, valueTtl, oldCode } = await scene('lifetimes');
  assert.match(mark, /^fill:[0-9a-f-]{36}$/);
  assert.equal(oldCode, 'SyntaxError');
  const bars = book.figureOf('지우기가 실패해도 옛 값은 언제 사라질까?').rows;
  assert.deepEqual([[bars[0].start, bars[0].value], [bars[1].start, bars[1].value]], [[0, 10], [10, 50]]);
  assert.ok(markTtl >= 9 && markTtl <= bars[0].value && valueTtl >= 49 && valueTtl <= bars[1].value);
  assert.match(book.text, /10초 \+ 50초 = 60초/);
  const [, late, minutes, seconds] = book.text.match(/커밋보다 (\d+)초 늦게 넣었다면 옛 값은 커밋부터 (\d+)분 (\d+)초까지/).map(Number);
  assert.equal(minutes * 60 + seconds, 600 + late);
});

test('비교표: 옛 값이 남는 때가 실행한 순서와 같다', async () => {
  const cells = cellsOf('네 방법은 무엇이 남고 무엇을 치를까?');
  const priceAfter = async (method, order) => (await scene('order', method, order)).price;
  assert.deepEqual([await priceAfter('twice', 'fillAfterBoth'), cells['한 번 더 지우기'][0]], [12_000, '더 늦게 채울 때']);
  assert.deepEqual([(await scene('versionReaderDies')).price, cells['버전 견주기'][0]], [12_000, '다시 확인하기 전에 꺼질 때']);
  assert.deepEqual([await priceAfter('marker', 'fillLast'), cells['표식'][0]], [10_000, '프라이머리에서 새로 읽고 세 조건을 지키면 없음']);
});

test('레플리카에서 읽으면 표식을 써도 옛 값이 들어간다', async () => {
  assert.deepEqual(await scene('replica'), { price: 12_000, db: 10_000 });
});

test('SET의 IFEQ: 그대로면 쓰고, 지워졌거나 바뀌었으면 쓰지 않는다', async () => {
  const kept = await scene('ifeq', 'kept');
  assert.ok(kept.ttl > 48 && kept.ttl <= 50);
  assert.deepEqual([kept.answer, kept.left], ['OK', 'new']);
  assert.deepEqual(await scene('ifeq', 'gone'), { answer: null, left: null, ttl: -2 });
  assert.deepEqual(await scene('ifeq', 'other'), { answer: null, left: 'fill:m2', ttl: -1 });
  const command = book.codeOf('SET의 IFEQ로 줄이기').split('\n')[0].split(' ');
  lab.cli(['SET', 'product:42', 'fill:m1']);
  assert.equal(lab.cli(command), 'OK');
  assert.equal(lab.cli(command), '');
  // 들어온 버전은 실행으로 알 수 없어 공식 문서에서 확인한 값을 그대로 견준다.
  assert.match(book.text, /Valkey 8\.1과 Redis 8\.4부터 `SET`에 `IFEQ`/);
});

test('목록: 가격을 담으면 남고, 번호만 담으면 늦은 채우기를 겹쳐도 새 값이다', async () => {
  assert.deepEqual(await scene('listWithPrice'), { detail: 10_000, list: 12_000 });
  assert.deepEqual(await scene('listOfIds'), { whileMarked: [12_000, 7_000, 9_000], after: [10_000, 7_000, 9_000], detail: 10_000 });
});

test('목록: 키가 없으면 채우고, 지워진 상품은 빼고, 빈 목록도 읽는다', async () => {
  assert.deepEqual(await scene('listEdges'), { filled: [12_000], again: [12_000], empty: [] });
});

test('세대 번호: 그림의 세 상태와 같다', async () => {
  const QUESTION = '세대를 바꾼 뒤 옛 목록은 어디에 있을까?';
  const { changed, old, oldTtl, price } = await scene('generation');
  assert.ok(changed && oldTtl > 0);
  const swapped = cellsOf(QUESTION, 'two');
  assert.deepEqual([swapped['목록 a1'], swapped['목록 b7']], [[won(old), '읽지 않음'], [won(price), '읽음']]);
  const lost = cellsOf(QUESTION, 'restart');
  assert.deepEqual(lost['목록 1'], [won((await scene('generationLost', 'number')).price), '다시 읽음']);
  assert.equal((await scene('generationLost', 'uuid')).price, 10_000);
  assert.equal((await scene('generationNamedLate')).price, 12_000);
  assert.deepEqual(await scene('generationVanishes'), { key: null, price: 12_000, saved: [] });
});

test('진단: 수정 전에 채웠으면 지우기가 빠진 것, 뒤면 늦은 채우기나 커밋 전 지우기다. 정상인 키는 값이 같다', async () => {
  const seen = async (kind) => { const { filledAfterChange, same, stale } = await scene('filledAt', kind); assert.ok(same); return { filledAfterChange, stale }; };
  assert.deepEqual(await seen('normal'), { filledAfterChange: true, stale: false });
  assert.deepEqual(await seen('late'), { filledAfterChange: true, stale: true });
  assert.deepEqual(await seen('early'), { filledAfterChange: true, stale: true });
  assert.deepEqual(await seen('failed'), { filledAfterChange: false, stale: true });
  const { judge } = book.steps[1];
  assert.match(judge, /수정하기 전에 채운 값이면 지우기가 빠진 것부터 의심합니다/);
  assert.match(judge, /수정한 뒤에 채운 옛 값이면 늦은 채우기, 커밋 전에 지우기/);
  assert.equal((await scene('delCounts')).empty, 0);
  lab.cli(['SET', 'product:42', 'x', 'EX', '600']);
  const [, ttl, expireAt] = book.codeOf('캐시를 채운 때 알아내기').split('\n').filter((line) => line && !/^(#|MULTI|EXEC)/.test(line)).map((line) => Number(lab.cli(line.split(' '))));
  assert.ok(Math.abs(expireAt - ttl - Date.now() / 1000) < 3);
  // 원고의 식에 값을 넣어, 넣은 지 200초 된 키의 채운 때가 나오는지 본다.
  const formula = book.codeOf('캐시를 채운 때 알아내기').match(/# 채운 때 = (.+)/)[1];
  const { filled } = await evaluate(`const filled = ${formula.replace('지금', 'now').replace('정한 TTL', 'chosen').replace('남은 TTL', 'left')};`, { now: 1_000, chosen: 600, left: 400 }, ['filled']);
  assert.equal(filled, 800);
});
