// 원고의 코드, 키 이름, 결과 표, 그림을 읽어 견준다. LAB_PRODUCT=redis로 다른 제품을 고른다.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { clusterSettings } from '../redis-common/cluster.mjs';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/16-sharding');
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const textOf = (cell) => cell.text ?? cell;
const card = (term) => book.chapter.sections.flatMap(({ blocks }) => blocks).find((block) => block.card?.term === term).card;

const peaks = [];
const withLab = async (work, more = {}) => {
  const lab = await startLab({ name: 'node-redis-sharding', product, servers: 3, memory: 104, settings: clusterSettings(product, { maxmemory: 0, ...more }) });
  try {
    const result = await work((...args) => lab.run('redis-sharding/scenes.mjs', ...args), lab);
    assert.deepEqual(lab.oomKilled(), []);
    peaks.push(lab.memoryPeakMiB(1));
    return result;
  } finally {
    lab.stop();
  }
};
after(() => console.log('서버 1의 최대 메모리(MiB)', Math.max(...peaks)));

test('그림과 카드의 슬롯과 서버는 캐시 서버가 답한 것과 같다', () => withLab(async (scene) => {
  const { states } = book.figureOf('중괄호를 어디에 두면 키가 어디로 갈까?');
  const braces = card('태그의 중괄호 규칙').figure.diagram.rows;
  const rows = states.flatMap((state) => state.rows);
  const places = await scene('places', ...rows.map(({ label }) => label), ...braces.map(({ label }) => label));
  assert.deepEqual(rows.map(({ cells }) => cells.map(textOf)), places.slice(0, rows.length).map(({ slot, server }) => [String(slot), `서버 ${server}`]));
  assert.deepEqual(braces.map(({ cells }) => textOf(cells[1])), places.slice(rows.length).map(({ slot }) => String(slot)));
  const [cart, later] = places;
  assertSays(`cart:user42는 ${cart.slot}, later:user42는 ${later.slot}입니다`, `${cart.slot}은 서버 ${cart.server}이 맡습니다`, `슬롯이 ${places[6].slot}으로 같습니다`);
}));

test('실험: 두 키의 슬롯이 같을 때만 함께 읽힌다', () => withLab(async (scene) => {
  const names = [...experiments[0].setup.matchAll(/`((?:cart|later|coupon|product):[^`]+)`/g)].map(([, name]) => name);
  assert.deepEqual(names, ['cart:user42', 'later:user42', 'coupon:user165', 'product:100', 'cart:{user42}', 'later:{user42}']);
  const pairs = await scene('pairs', ...names.slice(0, 2), 'cart:user1', 'later:user1', ...names.slice(2));
  const [header, ...rows] = tableOf(0);
  assert.deepEqual(header, ['두 키', '슬롯', '서버', '스크립트']);
  assert.deepEqual(rows.map(([label]) => label), ['회원 42의 두 키', '회원 1의 두 키', '쿠폰과 상품', '태그를 붙인 두 키']);
  assert.deepEqual(rows.map((row) => row.slice(1)), pairs.map(({ slots, servers, script }) => [slots.join(', '), servers.join(', '), script]));
  assert.deepEqual(pairs.map(({ direct }) => direct), pairs.map(({ script }) => script));
  assert.ok(pairs.every(({ client }) => client === '성공'));
  assertSays('캐시 서버는 슬롯이 다른 두 키의 `MGET`을 똑같이 거절합니다', 'node-redis로 읽으면 네 줄이 모두 성공합니다');
  const [, one] = pairs;
  assert.ok(book.chapter.predict.question.includes(`둘 다 서버 ${one.servers[0]}에 있습니다. 슬롯은 ${one.slots[0]}와 ${one.slots[1]}으로 다릅니다`));
}));

test('클라이언트는 MGET, MSET, DEL을 나눠 보내고 RENAME은 그대로 보낸다', () => withLab(async (scene) => {
  assert.deepEqual(await scene('split'), { MSET: 'OK', MGET: ['x', 'y'], RENAME: 'CROSSSLOT', DEL: 2 });
  assertSays('`MSET`과 `DEL`도 나눠 보내므로 일부만 바뀔 수 있습니다. 스크립트와 `RENAME`은 나눌 수 없어 오류가 그대로 올라옵니다');
}));

test('옛 표: 맡지 않은 서버는 MOVED로 새 주소를 주고, 클라이언트는 한 번만 되돌아온다', () => withLab(async (scene) => {
  const { slot, message, expected, first, second } = await scene('moved', 'cart:user42');
  assert.equal(message, expected);
  assert.deepEqual([first, second], [1, 0]);
  assertSays(`\`MOVED ${slot}\`과 새 주소를 돌려주고`, '`MOVED`는 첫 번째에만 나왔습니다');
}));

test('원고의 코드: 관계없는 키는 나눠 보내면 되고, 합치기는 태그가 있어야 된다', async () => {
  const { found, spread, errors } = await withLab((scene) => scene('fanOut'));
  assert.deepEqual(found, ['상품 1', '상품 2', '상품 3']);
  assert.deepEqual([spread, errors.CROSSSLOT], [[1, 1, 1], 0]);
  const { plain, tagged } = await withLab((scene) => scene('merge'));
  assert.deepEqual(plain, { result: 'CROSSSLOT', cart: { 1: '1', 7: '1' }, later: { 7: '2', 9: '1' } });
  assert.deepEqual(tagged, { result: '성공', cart: { 1: '1', 7: '3', 9: '1' }, later: {} });
});

test('그림: 상품 3,000개는 고르게 흩어지고, 같은 태그면 한 서버로 간다', () => withLab(async (scene) => {
  const { states } = book.figureOf('상품 3,000개는 서버마다 몇 개씩 갈까?');
  const shown = (id) => states.find((state) => state.id === id).rows;
  const { plain, wide } = await scene('spread', 3_000);
  for (const [id, counts] of [['plain', plain], ['wide', wide]]) {
    assert.deepEqual(shown(id).map(({ value, display }) => [value, display]), counts.map((count) => [count, `${count.toLocaleString('en-US')}개`]));
  }
}));

test('키를 하나씩 옮기는 도중: 남은 키는 답하고, 옮긴 키는 ASK를 따라가고, 둘을 함께 읽으면 TRYAGAIN이다', () => withLab(async (scene) => {
  const { before, during, seen, direct, all, after: last } = await scene('oneByOne');
  assert.deepEqual([before, all, last], ['성공', '성공', '성공']);
  assert.deepEqual(during, { stay: '성공', gone: '성공', both: 'TRYAGAIN' });
  assert.match(direct, /^ASK \d+ /);
  assert.ok(seen.ASK >= 1 && seen.TRYAGAIN >= 1);
  const labels = Object.fromEntries(book.figureOf('키를 하나씩 옮기는 도중에 물으면 누가 답할까?').states.map(({ id, edges }) => [id, [edges.x.label, edges.y.label]]));
  assert.deepEqual(labels, { stay: ['답함', undefined], gone: ['ASK', '다시 물음'], both: ['TRYAGAIN', undefined] });
}));

test('실험: 옮기는 동안의 읽기와 쓰기', async () => {
  const results = [];
  for (const how of ['legacy', 'handOver']) results.push(await withLab((scene) => scene('busy', how, 'many')));
  const [header, ...rows] = tableOf(1);
  assert.deepEqual(header, ['옮기는 방식', 'ASK', '두 키의 MGET', '카운터']);
  const reads = (seen) => (Object.keys(seen).every((name) => name === '성공') ? '모두 성공' : `${Object.keys(seen).filter((name) => name !== '성공').join(', ')}이 섞임`);
  assert.deepEqual(rows, results.map(({ errors, reads: seen, ok, views }, i) => [['키를 하나씩', '슬롯을 통째로'][i], errors.ASK > 0 ? '나옴' : '없음', reads(seen), ok === views ? '맞음' : '틀림']));
  for (const { writes, owner, to, moved } of results) assert.deepEqual([Object.keys(writes), owner, moved], [['성공'], to, 1]);
  assert.ok(results[1].errors.MOVED > 0);
});

test('빅키를 하나씩 옮기면 같은 서버의 다른 명령이 옮기는 시간의 큰 부분을 기다리고, 통째로 넘기면 그렇지 않다', async () => {
  const slow = await withLab((scene) => scene('busy', 'legacy', 'big'));
  const smooth = await withLab((scene) => scene('busy', 'handOver', 'big'));
  assert.ok(slow.slowest > smooth.slowest * 3, `${slow.slowest}ms, ${smooth.slowest}ms`);
  assertSays('필드 20만 개짜리 해시를 옮기는 동안 같은 서버의 다른 명령이 함께 기다렸습니다');
});

test('그림: 서버를 끄면 설정과 과반에 따라 답한다', async () => {
  assert.deepEqual(await withLab((scene) => scene('defaults')), { 'cluster-require-full-coverage': 'yes' });
  const { columns, rows } = book.figureOf('서버를 끄면 서버 1의 키는 읽힐까?');
  assert.deepEqual([columns, rows.map(({ label }) => label)], [['서버 3만 끔', '서버 2, 3을 끔'], ['켜짐', '꺼짐']]);
  for (const [i, full] of ['yes', 'no'].entries()) {
    for (const [k, down] of ['3', '2,3'].entries()) {
      const { mine } = await withLab((scene) => scene('coverage', down), { 'cluster-node-timeout': 2_000, 'cluster-require-full-coverage': full });
      assert.equal(textOf(rows[i].cells[k]), mine === '성공' ? '답함' : mine, `${full} ${down}`);
    }
  }
  assertSays('두 제품의 기본값은 켜짐입니다');
});

test('진단: 정상인 클러스터의 값', () => withLab(async (scene) => {
  const { state, assigned, ok, pfail, fail, keys } = await scene('healthy', 'cart:user42');
  assert.deepEqual([state, assigned, ok, pfail, fail, Number(keys)], ['ok', '16384', '16384', '0', '0', 1]);
  assertSays(`\`${state}\`와 ${ok}가 정상입니다`);
}));
