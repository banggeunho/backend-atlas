// 원고의 코드, 결과 표, 그림, 계산을 읽어 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/11-stampede');
let lab;
const scene = (...args) => lab.run('redis-stampede/scenes.mjs', ...args);
const headerOf = (index) => book.chapter.sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.output.split('\n')[0].split('\t');
const cardOf = (term) => book.chapter.sections.flatMap((s) => s.blocks).find((b) => b.card?.term === term).card;

before(async () => { lab = await startLab({ name: 'node-redis-stampede', product: process.env.LAB_PRODUCT, lifetime: 600 }); });
after(() => {
  if (!lab) return;
  try {
    assert.deepEqual(lab.oomKilled(), []);
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
  } finally {
    lab.stop();
  }
});

test('락의 조건을 하나씩 바꾼 결과가 표와 같다', async () => {
  const [again, skipped, short, dead] = [await scene('reread', 'true'), await scene('reread', 'false'), await scene('shortLock'), await scene('makerDies')];
  const got = ({ made }) => (made === 1 ? 'A가 채운 목록' : '직접 만든 목록');
  assert.deepEqual([again.lock, skipped.lock, short.lock, short.lockOfB], [0, 0, 0, 1]);
  // 값을 확인하지 않고 지우면 B의 락까지 사라진다.
  assert.equal((await scene('shortLock', 'del')).lockOfB, 0);
  assert.ok(dead.left && dead.whileLocked === 1);
  assert.deepEqual(headerOf(0), ['조건', 'DB 조회', 'B가 받은 것']);
  assert.deepEqual(book.experimentRows(0), [
    ['다시 읽음', String(again.db), got(again)],
    ['다시 읽지 않음', String(skipped.db), got(skipped)],
    ['만들기가 끝나기 전에 락 만료', String(short.db), '직접 만든 목록'],
    ['A가 채우지 못하고 락 만료', String(dead.db), '락 만료 뒤 직접 만든 목록'],
  ]);
});

test('요청 100개가 몰린 결과가 표와 같다', async () => {
  const row = async (label, name) => {
    const seen = await scene('crowd', name);
    assert.deepEqual([seen.final, seen.lock], [seen.db, 0]);
    return [label, String(seen.db), String(seen.waited)];
  };
  assert.deepEqual(headerOf(1), ['방법', 'DB 조회', '기다린 요청']);
  assert.deepEqual(book.experimentRows(1), [
    await row('대책 없음', 'none'), await row('서버 안에서 합치기', 'local'), await row('서버끼리 하나만', 'lock'),
    await row('옛 값 먼저, 합치지 않음', 'staleOnly'), await row('옛 값 먼저 + 서버끼리 하나만', 'staleLock'),
  ]);
});

test('진행 중인 만들기를 함께 기다리고, 실패도 함께 받고, 끝나면 새로 만든다', async () => {
  assert.deepEqual(await scene('once'), { during: 2, after: 1, failed: ['실패', '실패'], retry: 'ok' });
});

test('기다림에는 끝이 있고, 만들기가 실패해도 락을 지운다', async () => {
  const { message, waited, lock } = await scene('givesUp');
  assert.deepEqual([message, waited, lock], ['목록을 아직 못 만듦', 4000, 'other']);
  assert.match(book.text, /4초 남짓/);
  assert.deepEqual(await scene('makingFails'), { message: 'DB 오류', lock: 0, made: 1 });
});

test('기다리는 요청이 보내는 명령: 합치기를 겹치면 앱 서버마다 하나만 묻는다', async () => {
  assert.deepEqual(await scene('pollCost', 'none'), [4000, 4000]);
  assert.deepEqual(await scene('pollCost', 'once'), [160, 160]);
  assert.match(book.text, /599개가 기다리면 1초에 약 1만 2천 개/);
  assert.equal(Math.round(599 * 10 * 2 / 1000), 12);
});

test('옛 값 먼저: read를 바꾸지 않으면 새로 만들지 않고, 도중에 키가 지워져도 목록을 받는다', async () => {
  assert.deepEqual(await scene('forgottenRead'), { reads: 0, made: 0 });
  assert.deepEqual(await scene('goneWhileRenewing'), { got: 1, db: 1 });
});

test('옛 값 먼저: 1시간 뒤 새로 만들고 2시간 남긴다', async () => {
  assert.deepEqual(await scene('staleLife'), { renewIn: 60, ttl: 120, first: 1, fresh: 1, old: 0, next: 2, error: null });
});

test('만료를 흩으면 1초에 몰리는 키가 줄고, 한 번만 뽑으면 그대로다', async () => {
  const [same, spread, constant] = [await scene('spread', 'same'), await scene('spread', 'spread'), await scene('spread', 'constant')];
  console.log('1초에 가장 많이 만료되는 키', JSON.stringify({ same, spread, constant }));
  assert.deepEqual([same.most, constant.most], [1000, 1000]);
  assert.ok(spread.most <= 12 && spread.range[0] >= 3600 && spread.range[1] <= 4199);
  const bars = book.figureOf('만료를 흩으면 1초에 몇 개가 만료될까?').rows;
  assert.deepEqual(bars.map(({ value }) => value), [1000, Math.round(1000 / 600 * 10) / 10]);
});

test('진단: 평소, 한 키, 많은 키가 지표에서 다르게 보인다', async () => {
  assert.deepEqual(await scene('signals'), { usual: { misses: 0, expired: 0 }, oneKey: { misses: 100, expired: 1 }, manyKeys: { misses: 100, expired: 100 } });
  lab.cli(['SET', 'list:home', 'x', 'EX', '600']);
  const [stats, lock, expireAt] = book.codeOf('만료와 락의 상태 보기').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => lab.cli(line.split(' ')));
  assert.match(stats, /^keyspace_misses:\d+/m);
  assert.match(stats, /^expired_keys:\d+/m);
  assert.equal(lock, '-2');
  assert.ok(Math.abs(Number(expireAt) - 600 - Date.now() / 1000) < 3);
});

test('카드: fetchMethod는 캐시 객체마다 한 번 부르고, 확률은 식과 같다', async () => {
  assert.deepEqual(await scene('fetchMethod'), { same: 1, both: 2 });
  const seen = await scene('early');
  console.log('미리 만들 확률', JSON.stringify(seen));
  const rows = cardOf('확률로 미리 만들기').figure.diagram.rows;
  const formula = (left) => Math.round(Math.exp(-left / 2) * 1000) / 10;
  assert.deepEqual(rows.map(({ value }) => value), [10, 6, 2, 0].map(formula));
  [seen.ten, seen.six, seen.two, seen.zero].forEach((share, i) => assert.ok(Math.abs(share - rows[i].value) < 0.6));
  assert.ok(seen.overlapped > 0);
});

test('본문의 계산이 맞다', () => {
  assert.match(book.text, /300 × 2 = \*\*600개/);
  assert.ok(1 - 600 / (300 * 3600) > 0.999 && 300 * 3600 === 1_080_000);
  const { states } = book.figureOf('허용할 시간과 DB 사이에 자리가 있을까?');
  const [desc, price] = states.map(({ rows }) => rows);
  assert.deepEqual([desc[0].start, desc[1].value, desc[2].start + desc[2].value], [20_000 / 100, 600 - 1 - 5, 594]);
  assert.deepEqual([price[0].start, price[1].value], [3000 / 20, 60 - 1 - 5]);
  assert.ok(300 >= 200 && 300 + 119 <= 594);
  assert.match(book.text, new RegExp(`1초에 ${Math.round(20_000 / 300)}개쯤 만들어 DB의 여유가 3분의 1`));
});

test('명령을 하나씩 무작위로 섞는다', { timeout: 400_000 }, async () => {
  const add = (sum, next) => Object.fromEntries(Object.keys(next).map((key) => [key, (sum?.[key] ?? 0) + next[key]]));
  const seen = {};
  for (const [name, times] of [['skip', 2], ['lock', 6], ['stale', 4]]) {
    for (let seed = 1; seed <= times; seed += 1) seen[name] = add(seen[name], await scene('shuffle', name, 500, seed));
  }
  const merged = [];
  for (let seed = 1; seed <= 6; seed += 1) merged.push(await scene('merged', 500, seed));
  console.log('무작위로 섞은 결과', JSON.stringify({ ...seen, merged }));
  assert.ok(seen.skip.more > 0);
  assert.equal(seen.lock.once, seen.lock.rounds);
  assert.equal(seen.stale.once, seen.stale.rounds);
  assert.ok(merged.every(({ stale, filled, quietMost }) => stale === 0 && filled > 0 && quietMost === 1));
});
