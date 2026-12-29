// 원고의 코드, 결과 표, 계산을 읽어 견준다. LAB_PRODUCT=redis로 다른 제품에서도 돌린다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../redis-common/lab.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const product = process.env.LAB_PRODUCT ?? 'valkey';
const book = openChapter('redis/01-local-remote');
const experiments = book.chapter.sections.flatMap(({ blocks }) => blocks).flatMap(({ experiment }) => experiment ?? []);
const tableOf = (index) => experiments[index].output.split('\n').map((line) => line.split('\t'));
const manuscript = JSON.stringify(book.chapter);
const assertSays = (...phrases) => phrases.forEach((phrase) => assert.ok(manuscript.includes(phrase), `원고에 없음: ${phrase}`));
const cardOf = (term) => book.chapter.sections.flatMap(({ blocks }) => blocks).find(({ card }) => card?.term === term).card;
let lab;
const scene = (...args) => lab.run('redis-local-remote/scenes.mjs', ...args);

before(async () => { lab = await startLab({ name: 'node-redis-local-remote', product }); });
after(() => {
  if (!lab) return;
  try {
    console.log('서버의 최대 메모리(MiB)', lab.memoryPeakMiB());
    assert.deepEqual(lab.oomKilled(), []);
  } finally {
    lab.stop();
  }
});

test('앱 서버가 늘면 로컬만 쓰는 DB 조회가 함께 는다', async () => {
  const measured = [['방법', 'DB, 2대', 'DB, 20대', '원격, 2대 / 20대']];
  for (const [label, kind] of [['로컬만', 'local'], ['원격만', 'remote'], ['둘 다', 'both']]) {
    const [few, many] = [await scene('spread', kind, 2, 100), await scene('spread', kind, 20, 100)];
    measured.push([label, `${few.db}번`, `${many.db}번`, `${few.remote}번 / ${many.remote}번`]);
  }
  assert.deepEqual(tableOf(1), measured);
  assert.match(experiments[1].setup, /같은 상품을 100번 .*2대와 20대로/);
  const both = await scene('spread', 'both', 20, 100);
  assertSays(`네트워크를 건너는 조회가 100번에서 ${both.remote === 20 ? '앱 서버 수만큼' : `${both.remote}번`}으로 줄었습니다`, both.db === 1 ? '원격만 쓸 때와 같은 한 번' : `${both.db}번`);
  assert.deepEqual(book.chapter.predict.options.find(({ correct }) => correct).text, measured[1][2]);
});

test('그림: 네 대에 여덟 건이면 로컬은 네 번, 원격은 한 번 DB에 간다', async () => {
  const { nodes, states } = book.figureOf('같은 요청 여덟 건에서 DB는 몇 번 불릴까?');
  assert.deepEqual(nodes.slice(0, 3).map(({ label }) => label), ['같은 상품 조회 8건', '앱 서버 1, 2', '앱 서버 3, 4']);
  for (const [kind, label] of [['local', '로컬만'], ['remote', '원격만'], ['both', '둘 다']]) {
    const { db, remote } = await scene('spread', kind, 4, 8);
    const state = states.find(({ id }) => id === kind);
    const half = (kind === 'local' ? db : remote) / 2;
    const near = kind === 'remote' ? '저장하지 않음' : `미스 ${half}, 히트 ${4 - half}`;
    const far = kind === 'local' ? '없음, 바로 DB로' : `미스 ${db}, 히트 ${remote - db}`;
    assert.equal(state.label, label);
    assert.deepEqual(['s1', 's2', 'r', 'db'].map((id) => state.nodes[id].sub), [near, near, far, `${db}번 조회`], kind);
    assert.deepEqual(['c', 'd', 'e'].map((id) => state.edges[id].label), [`${half}건`, `${half}건`, `${db}건`], kind);
    assert.ok(state.note.startsWith(kind === 'local' ? `DB 조회 ${db}번.` : `DB 조회 ${db}번, 원격 조회 ${remote}번.`), kind);
  }
});

test('가격이 바뀐 앞뒤로 나눠 채우면 앱 서버마다 값이 다르다', async () => {
  const kinds = [['로컬만', 'local'], ['원격만', 'remote'], ['둘 다', 'both']];
  const found = {};
  for (const [, kind] of kinds) found[kind] = (await scene('differ', kind)).prices.slice(0, 4).map((price) => price.toLocaleString('en'));
  assert.deepEqual(tableOf(0), [['방법', '앱 서버 1, 2, 3, 4가 돌려준 가격'], ...kinds.map(([label, kind]) => [label, found[kind].join(', ')])]);
  const [same, ...others] = kinds.filter(([, kind]) => new Set(found[kind]).size === 1);
  assert.deepEqual(others, []);
  assertSays(`${same[0]} 쓰면 모두 같은 값을 돌려줬습니다`);
  // 움직이는 그림: 가격이 바뀐 뒤 앱 서버 1에 처음 보이는 값.
  for (const { id, label, events } of book.chapter.animation.states) {
    assert.equal(label, kinds.find(([, kind]) => kind === id)[0]);
    const seen = events.find(({ actor, label: shown }) => actor === 'a' && shown?.includes('보임'));
    assert.equal(seen.label, `${found[id][0]} 보임`, id);
  }
});

test('원격을 지운 바로 뒤에는 원격이 비어 있는데도 로컬의 옛 값이 보인다', async () => {
  assert.deepEqual(await scene('emptyRemote'), { remote: null, ttl: -2, shown: 10_000 });
  assertSays('원격이 새 값이거나 비어 있는데 화면이 옛 값이면 로컬부터 의심하고');
});

test('어디에서 찾았든 같은 모양을 돌려준다', async () => {
  const { shapes, reads } = await scene('shapes');
  assert.equal(reads, 1);
  assert.deepEqual(shapes[0], [['name', 'string'], ['price', 'number'], ['saleEndsAt', 'string']]);
  assert.deepEqual([shapes[1], shapes[2]], [shapes[0], shapes[0]]);
  assertSays('어디에서 찾았든 **같은 모양**');
});

test('원격에서 만료 직전의 값을 받으면, 원격에서 사라진 뒤에도 로컬에 남는다', async () => {
  assert.deepEqual(await scene('overlap'), { taken: 10_000, afterRemote: 10_000, afterLocal: 12_000 });
});

test('앱 서버를 새로 띄우면 로컬은 비고 원격은 남는다', async () => {
  const { local, remote } = await scene('redeploy');
  assert.deepEqual([local, remote], [[4, 4], [1, 0]]);
  const row = book.figureOf('로컬과 원격은 무엇을 맞바꿀까?').rows.find(({ label }) => label === '앱을 배포하면');
  assert.deepEqual(row.cells.map(({ text }) => text), [local[1], remote[1]].map((reads) => (reads ? '비어서 시작' : '남아 있음')));
});

test('꺼낸 객체를 고치면 캐시 안의 값이 바뀌고, 새 객체를 만들면 그대로다', async () => {
  const found = await scene('mutate');
  assert.deepEqual(found, { broken: 9_000, shown: 9_000, kept: 10_000, remoteKept: 10_000 });
  assertSays(`캐시 안의 가격도 ${found.broken.toLocaleString('en')}원이 된다`, 'local.set(key, Object.freeze(product))');
  assert.equal(await scene('freeze'), 'TypeError');
});

test('로컬 캐시는 정한 개수를 넘지 않고, 없는 상품은 저장하지 않는다', async () => {
  assert.deepEqual(await scene('limits'), { size: 10_000, first: false, ttl: 10_000 });
  assert.deepEqual(await scene('missing'), { found: null, keys: 0 });
});

test('원고의 계산: 히트율은 n ÷ (n + 1)이고, 무작위로 보낸 결과와 같다', async () => {
  const { columns, rows } = book.figureOf('앱 서버가 늘면 히트율은 얼마나 떨어질까?');
  const sizes = columns.map((column) => Number(column.match(/(\d+)대/)[1]));
  const requests = rows.map((row) => Number(row.label.match(/([\d,]+)번/)[1].replace(',', '')));
  assert.deepEqual([sizes, requests], [[2, 20], [1000, 100, 20]]);
  const formula = (servers, count) => { const n = count / servers; return n / (n + 1); };
  const percent = (rate) => `${Number((rate * 100).toFixed(rate > 0.99 ? 1 : 0))}%`;
  for (const [i, count] of requests.entries()) {
    for (const [j, servers] of sizes.entries()) {
      const { rate, unused } = await scene('rates', servers, count, 'random');
      const turn = await scene('rates', servers, count, 'turn');
      console.log(`10초에 ${count}번, ${servers}대: 식 ${formula(servers, count).toFixed(4)}, 무작위 ${rate.toFixed(4)}, 돌아가며 ${turn.rate.toFixed(4)}, 다시 안 읽힘 ${unused.toFixed(3)}`);
      assert.ok(Math.abs(rate - formula(servers, count)) < 0.005);
      const cell = rows[i].cells[j];
      assert.equal(cell.text ?? cell, percent(formula(servers, count)));
      if (count === 20 && servers === 20) assert.ok(Math.abs(unused - 1 / 3) < 0.05 && turn.rate < rate - 0.1);
    }
  }
  const [few, many] = [formula(2, 100), formula(20, 100)];
  const growth = (1 - many) / (1 - few);
  assert.ok(growth > 8 && growth < 9);
  assert.deepEqual(book.chapter.situation.facts.map(({ label, value }) => [label, value]), [['앱 서버', '2대 → 20대'], ['인기 상품 조회', '10초에 100번'], ['히트율', `${percent(few)} → ${percent(many)}`], ['로컬 캐시의 만료', '10초']]);
  assertSays(`${percent(few)}에서 ${percent(many)}로 떨어졌습니다`, `50 ÷ 51, ${percent(few)}입니다`, `5 ÷ 6, ${percent(many)}입니다`, `미스는 ${percent(1 - few)}에서 ${percent(1 - many)}로`, 'DB의 상품 조회가 여덟 배 넘게', '셋 가운데 하나쯤은 다시 읽히지 않은 채', '나머지 80건은 메모리에서');
});

test('그림: 겹친 시간은 앞 막대의 끝에서 시작하고, 길이는 코드의 만료 시간이다', () => {
  const [remote, local] = [Number(book.codeOf('로컬 → 원격 → DB 순서로 찾기').match(/EX: (\d+)/)[1]), Number(book.codeOf('크기와 만료를 정한 로컬 캐시').match(/ttl: ([\d_]+)/)[1].replace('_', '')) / 1000];
  const seconds = { '원격 캐시': remote, '로컬 캐시': local, 'DB에서 읽고 넣기까지': 5 };
  const { states } = book.figureOf(`원격 ${remote}초와 로컬 ${local}초를 겹치면 언제까지 보일까?`);
  for (const { rows } of states) rows.forEach(({ label, start, value, display }) => assert.deepEqual([value, display], [seconds[label], `${start}~${start + value}초`]));
  assert.deepEqual(states.map(({ label, rows }) => [label, ...rows.map(({ start }) => start)]), [['바로 가져옴', 0, 0], ['만료 직전에 가져옴', 0, remote], ['원격에 늦게 넣음', 0, 5, 5 + remote]]);
  assertSays(`길게는 ${remote + local}초쯤`, `거의 ${5 + remote + local}초 동안`);
});

test('카드의 계산: 로컬 캐시의 메모리는 앱 서버 수만큼이다', () => {
  assertSays('상품 1만 개가 50MB라면 앱 서버 스무 대에서는 1,000MB', '"label":"로컬: 앱 서버 20대의 합"', `"display":"${(50 * 20).toLocaleString('en')}MB"`);
});

test('원고의 기록: 만료 60초, 없는 키는 -2, JSON은 날짜와 빈 필드를 바꾼다', async () => {
  await scene('spread', 'both', 1, 1);
  const left = Number(lab.cli(['TTL', 'product:42']));
  assert.ok(left > 50 && left <= 60);
  assert.equal(lab.cli(['TTL', 'product:1']), '-2');
  lab.cli(['SET', 'forever', 'x']);
  assertSays(`TTL이 \`${lab.cli(['TTL', 'forever'])}\`이면 만료가 없는 키이고, \`${lab.cli(['TTL', 'product:1'])}\`면 키가 없는 것`);
  const back = JSON.parse(JSON.stringify({ at: new Date(0), none: undefined, price: 10000 }));
  const { rows } = cardOf('직렬화').figure.diagram;
  assert.deepEqual(rows.map(({ label, cells }) => [label, cells[1].text]), [['숫자, 문자열', back.price === 10000 ? '같음' : '다름'], ['날짜', typeof back.at === 'string' ? '문자열' : 'Date 객체'], ['값이 없는 필드', 'none' in back ? '남음' : '필드가 사라짐']]);
});
