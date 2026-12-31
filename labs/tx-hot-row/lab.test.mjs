// 원고의 코드와 표를 읽어 그대로 실행하고 견준다. LAB_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../tx-common/lab.mjs';
import { chapter, codeOf, experimentTable, figureOf, text } from './book.mjs';

let lab;
const scene = (name) => lab.run('tx-hot-row/scenes.mjs', name);

before(async () => {
  lab = await startLab({ name: 'node-pg-tx-hot-row' });
  lab.sqlFile('pg-common/schema.sql', { tables: 'stock,orders' });
  lab.sqlFile('pg-common/load.sql', { tables: 'stock', product_rows: 10000 });
  lab.sqlFile('tx-hot-row/schema.sql');
  lab.sql(codeOf('재고 1,000개를 조각 10개로'));
});
after(() => {
  if (!lab) return;
  console.log('데이터 디렉터리(MiB)', lab.dataMiB());
  lab.stop();
});

test('조각은 열 개이고 합은 1,000개다', () => {
  assert.equal(lab.sql('SELECT count(*), sum(quantity) FROM stock_shard'), '10|1000');
});

test('행 하나면 락을 쥔 연결은 하나, 열 개로 나누면 열이다', async () => {
  const [one, ten] = [await scene('holdOne'), await scene('holdTen')];
  assert.deepEqual(experimentTable(0), [
    ['재고를 둔 곳', '고치는 중인 연결', '기다리는 연결'],
    ['행 하나', String(one.holding), String(one.waiting)],
    ['행 10개', String(ten.holding), String(ten.waiting)],
  ]);
  assert.deepEqual(one.events, { transactionid: 1, tuple: 18 });
});

test('요청 100개를 끝까지 보내도 한 행을 함께 고치는 연결은 없다', async () => {
  const [one, ten] = [await scene('finishOne'), await scene('finishTen')];
  assert.deepEqual(one, { most: 1, sold: 100, left: 0 });
  assert.deepEqual([ten.sold, ten.left], [100, 0]);
  assert.ok(ten.most > 1 && ten.most <= 10, `함께 고친 연결 ${ten.most}`);
});

test('고른 조각만 보면 재고가 남아도 품절이고, 다른 조각을 찾으면 모두 팔린다', async () => {
  const [picked, all] = [await scene('sellPicked'), await scene('sellAll')];
  assert.equal(picked.sold + picked.left, 100);
  assert.deepEqual(all, { sold: 100, left: 0, more: 0 });
  assert.equal(text.match(/\*\*(\d+)개만 팔렸습니다/)[1], String(picked.sold));
  assert.equal(text.match(/(\d+)명은 재고가 남아/)[1], String(picked.left));
});

test('마지막 1개: 기다리면 롤백 뒤에 팔고, SKIP LOCKED면 재고를 남긴 채 품절이다', async () => {
  assert.deepEqual(await scene('lastWait'), { got: 1, left: 0 });
  assert.deepEqual(await scene('lastSkip'), { got: 0, left: 1 });
});

test('주문을 겹쳐도 한 바퀴 돌면 모두 팔리고 오류가 없다. 상품 둘을 번호 순서로 사도 같다', async () => {
  const [, orders] = text.match(/1개씩 사는 주문 (\d+)건을 연결 20개로 겹쳐 보내자 \*\*100개가 모두 팔렸고\*\* 데드락은 없었습니다/);
  assert.equal(orders, '200');
  assert.match(text, /상품 둘을 사는 주문 200건을 겹쳐도 데드락은 없었습니다/);
  const { tried, ...book } = await scene('bookShard');
  assert.deepEqual(book, { sold: 100, left: 0, more: false });
  assert.deepEqual(tried, [3, 4, 5, 6, 7, 8, 9, 0, 1, 2]);
  assert.match(text, /3, 4, … 9, 0, 1, 2의 순서로/);
  for (const round of await scene('crowdOne')) assert.deepEqual(round, { sold: 100, codes: [], mostSent: 10, left: 0 });
  for (const round of await scene('crowdTwo')) assert.deepEqual(round, { sold: 100, codes: [], mostSent: 10, left: 0 });
  assert.deepEqual(await scene('crossed'), ['40P01', 1].toSorted());
});

test('한 바퀴 돌기: 모두 1개씩 사면 서로의 조각으로 가도 끝나고, 1개와 2개가 섞이면 데드락이 난다. 저장점으로 되돌리면 나지 않는다', async () => {
  assert.deepEqual(await scene('sameNeed'), ['0,0']);
  assert.ok((await scene('mixedNeed')).includes('40P01'));
  assert.deepEqual(await scene('mixedReleased'), [1, 0]);
  assert.deepEqual(await scene('keepsFirst'), [4, 0, 4]);
});

test('하위 쿼리로 찾으면 비어 버린 조각의 락을 쥔 채 이미 빈 조각을 기다려 데드락이 난다', async () => {
  assert.deepEqual(await scene('zeroRows'), { waited: [0, '55P03'], fresh: [0, '비어 있음'] });
  assert.deepEqual((await scene('drainSearch')).map(String).toSorted(), ['0', '40P01']);
  assert.deepEqual(await scene('drainWalk'), [0, 0]);
});

test('배치가 번호 순서로 먼저 잠그지 않으면 상품 둘을 사는 주문과 데드락이 난다', async () => {
  assert.match(text, /상품 5와 40을 차례로 사는 주문과 겹치자 한쪽이 \*\*데드락\*\*/);
  assert.ok((await scene('batchPlain')).includes('40P01'));
  assert.deepEqual(await scene('batchLocked'), [1, 1000]);
});

test('배치: 한 번에 커밋하면 고친 상품이 모두 기다리고, 나누면 지금 묶음만 기다린다', async () => {
  const [once, split] = [await scene('batchOnce'), await scene('batchSplit')];
  assert.deepEqual(experimentTable(1), [
    ['주문한 상품', '한 번에 커밋', '1,000개씩 커밋'],
    ...['상품 1', '상품 1500', '상품 5000'].map((product, i) => [product, once[i], split[i]]),
  ]);
  assert.deepEqual(await scene('midway'), { result: '기다림', byBatch: true });
});

test('재고를 마지막에 줄이면 그전까지 다른 주문이 지나가고, 품절이면 함께 취소된다', async () => {
  assert.deepEqual(await scene('late'), { whileSaving: '지나감', sold: [true, 1], soldOut: [false, 1], stockFirst: '기다림' });
});

test('쌓기: 서로 기다리지 않고, 커밋 전의 행은 다음에 더한다. 한도는 지키지 못한다', async () => {
  assert.deepEqual(await scene('append'), { waiting: 0, first: 4, second: 5, rest: 0 });
  assert.deepEqual(await scene('oversell'), { counts: [1, 1], left: -1 });
});

test('진단: 무관한 배치와 다른 데이터베이스의 줄이 있어도, 몰린 상품과 그 락을 쥔 연결만 나온다', async () => {
  assert.deepEqual(await scene('diagnose'), { normal: 0, waits: { transactionid: 1, tuple: 3 }, step: ['transactionid', 'tuple'], places: [3], product: [7], heads: [[true, 'idle in transaction']], allHeads: 3 });
});

test('원고의 계산: 락을 쥔 시간으로 구한 상한이 그림, 본문, 문제와 같다', () => {
  const limits = figureOf('트랜잭션의 어느 부분이 락을 쥔 시간일까?').states.map(({ rows, note }) => {
    const held = rows.filter((row) => row.tone === 'warn').reduce((sum, row) => sum + row.value, 0);
    assert.match(note, new RegExp(`= ${held}ms`));
    return Math.round(1000 / held);
  });
  assert.deepEqual(limits, [100, 333]);
  const [, wait] = text.match(/락을 쥔 시간이 (\d+)ms면/);
  const perSecond = 1000 / Number(wait);
  const arriving = Number(chapter.situation.facts[0].value.match(/초당 (\d+)건/)[1]);
  assert.ok(text.includes(`**초당 ${perSecond}건을 넘을 수 없습니다**`));
  assert.ok(text.includes(`초당 ${arriving}건이 들어오면 1초마다 ${arriving - perSecond}건씩 밀리고, 떠나는 고객이 없다면 10초 뒤에는 ${(arriving - perSecond) * 10}건이`));
  assert.ok(text.includes(`초당 ${limits[0]}건에서 약 ${limits[1]}건`));
  assert.ok(text.includes(`계산한 상한은 초당 약 ${limits[1]}건이 됐고`));
  assert.ok(text.includes(`3ms까지 줄여도 초당 약 ${limits[1]}건`));
});

test('원고의 문제와 연습: 락을 쥔 시간으로 구한 상한과 같다', () => {
  const held = (sentence) => 1000 / Number(sentence.match(/(\d+)ms/)[1]);
  assert.equal(chapter.predict.options.find((option) => option.correct).text, `약 ${held(chapter.predict.question)}건`);
  const [coupon, event] = chapter.practice.cases;
  assert.ok(coupon.judge.last.why.includes(`초당 ${held(coupon.conditions[0])}건에서 ${held(coupon.conditions[2])}건으로`));
  assert.ok(event.judge.last.why.includes(`초당 ${held(event.conditions[0])}건이라`));
  assert.ok(event.judge.limit.why.includes(`초당 ${held(event.conditions[0])}건만`));
});
