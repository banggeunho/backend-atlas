import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DENSE_BYTES, REGISTERS, add, createHll, estimate, merge, standardError } from './hll.mjs';
import { CASES, average, judge, percentile, world } from './latency.mjs';
import { HASHES, SALES, SERVERS, correction, countRows, guess, mergeAll, place, smallest, summarize } from './toy.mjs';
import { ROUTES, compare, oneDay, sampledByRequest, sampledByVisitor, summaries, twoDays } from './visitors.mjs';

const CHAPTER = new URL('../../content/data-structures/09-approximate-counting.json', import.meta.url);
const book = { skip: !existsSync(CHAPTER) };
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = (type) => chapter().sections.flatMap((s) => s.blocks).filter((b) => b[type]).map((b) => b[type]);
const rowsOf = (answers) => {
  const figures = [...blocks('figure'), ...blocks('card').map((c) => c.figure).filter(Boolean)];
  const { diagram } = figures.find((f) => f.answers.startsWith(answers));
  return diagram.rows.map((r) => [r.label, ...(r.cells?.map((c) => c.text ?? c) ?? [r.display])]);
};
const outputOf = (index) => blocks('experiment')[index].output.split('\n').slice(1).map((l) => l.split('\t'));
// 굵은 글씨와 코드 표시를 뗀 본문에서 찾는다.
const says = (...texts) => {
  const prose = JSON.stringify(chapter()).replace(/\*\*|`/g, '');
  texts.forEach((text) => assert.ok(prose.includes(text), `원고에 없음: ${text}`));
};

const comma = (n) => n.toLocaleString('en-US');
const range = (list) => [Math.min(...list), Math.max(...list)];
const won = (n) => `${Math.floor(n / 10_000)}만 ${(n % 10_000) / 1000}천 원`;
const spanOf = (list, show) => [...new Set(range(list).map(show))].join('~');
const SEEDS = [1, 2, 3, 4, 5];
const VISITORS = 200_000;
const day = (seed, route = ROUTES.spread) => oneDay({ visitors: VISITORS, servers: 4, seed, route });
const [ONE, TWO] = SERVERS;
const TRIALS = twoDays({ runs: 400, seed: 77 });

test('작은 예: 두 요약을 합치면 여섯 명을 한곳에서 센 요약과 같다', () => {
  assert.deepEqual([summarize(ONE), summarize(TWO)], [[1, 4, 4, 0], [2, 0, 4, 1]]);
  assert.deepEqual(mergeAll([summarize(ONE), summarize(TWO)]), [2, 4, 4, 1]);
  assert.deepEqual(summarize(Object.keys(HASHES)), [2, 4, 4, 1]);
  assert.deepEqual([ONE.length + TWO.length, new Set([...ONE, ...TWO]).size], [8, 6]);
});

test('원고의 해시 표와 애니메이션은 작은 예와 같다', book, () => {
  assert.deepEqual(rowsOf('손님의 해시는'), Object.entries(HASHES).map(([who, hash]) =>
    [who, `${hash.slice(0, 2)} ${hash.slice(2)}`, `${place(hash).register}`, `${place(hash).rank}`]));
  const labels = chapter().animation.states.find((s) => s.id === 'sketch').events.map((e) => e.label);
  for (const summary of [summarize(ONE), summarize(TWO), summarize(Object.keys(HASHES))]) assert.ok(labels.includes(summary.join(' ')));
  says(`서버 1의 요약은 ${summarize(ONE).join(', ')}이고 서버 2의 요약은 ${summarize(TWO).join(', ')}입니다`);
});

test('원고의 어림 단계는 칸의 값에서 계산된다', book, () => {
  const registers = summarize(Object.keys(HASHES));
  const { people, mean, total, answer } = guess(registers);
  const constant = correction(registers.length).toFixed(2);
  assert.deepEqual(rowsOf('칸의 값에서').map((r) => r.slice(1)), [
    ['적힌 그대로', registers.join(', ')],
    ['2를 그만큼 곱함', people.join(', ')],
    ['조화 평균', `${mean.toFixed(1)}명`],
    [`칸의 수 ${registers.length}를 곱함`, `${total.toFixed(1)}명`],
    [`상수 ${constant}을 곱함`, `${answer.toFixed(1)}명`],
  ]);
  says(`결과는 ${mean.toFixed(1)}명`, `실제는 6명인데 ${answer.toFixed(1)}명이`, `약 ${Math.round(answer)}명입니다. 실제 6명과`);
  says(`네 칸이면 ${constant}이고, 칸이 많으면 ${correction(1024).toFixed(2)}에`);
});

test('서버별 요약을 합치면 한곳에서 센 요약과 칸마다 같다', () => {
  const today = oneDay({ visitors: 20_000, servers: 4, seed: 9, route: ROUTES.spread });
  const whole = createHll();
  for (let visitor = 0; visitor < 20_000; visitor += 1) add(whole, today.idOf(visitor));
  assert.deepEqual(merge(summaries(today)), whole);
});

test('원고의 방문자 표는 실습의 값과 같다', book, () => {
  const runs = SEEDS.map((seed) => compare(day(seed)));
  const off = (n) => (n / VISITORS - 1) * 100;
  const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;
  const sums = runs.map((r) => r.sum);
  const merged = runs.map((r) => r.merged);
  assert.deepEqual(outputOf(0), [
    ['개수를 더함', spanOf(sums, (n) => `${(n / 10_000).toFixed(1)}만`), `+${spanOf(sums, (n) => off(n).toFixed(0))}%`, '숫자 4개'],
    ['ID의 합집합', spanOf(runs.map((r) => r.union), comma), '0%', `${Math.round(runs[0].idBytes / 1024 ** 2)}MiB`],
    ['요약을 합침', spanOf(merged, comma), `${spanOf(merged, (n) => signed(off(n)))}%`, `${runs[0].hllBytes / 1024}KB`],
  ]);
  const [sum, bytes] = [sums[0], runs[0].idBytes];
  says(`더하면 ${Math.round(sum / 10_000)}만 명인데`, `${Math.round(sum / 10_000)}만 명이 됐습니다`, `ID는 ${Math.round(sum / 10_000)}만 개이고`, `하루에 ${Math.round(bytes / 1024 ** 2)}MiB`);
  says(`양이 ${Math.round(bytes / runs[0].hllBytes / 100) * 100}분의 1로`, `더한 값이 ${(sum / VISITORS).toFixed(1)}배`);
  says(`${Math.round(sum / 10_000)}만이던 숫자는 20만 ${Math.round((Math.max(...merged) - VISITORS) / 1000)}천 명`);
});

test('손님마다 서버를 고정하면 더한 값도 맞는다', () => {
  assert.equal(compare(day(1, ROUTES.sticky)).sum, VISITORS);
});

test('크기와 표준 오차는 원고와 같다', book, () => {
  assert.deepEqual([REGISTERS, DENSE_BYTES], [16_384, 12 * 1024]);
  const errors = rowsOf('칸을 늘리면').map(([label, , error]) => [Number(label.replace(/\D/g, '')), error]);
  assert.deepEqual(errors, [1024, 4096, 16_384, 65_536].map((m) => [m, `${(standardError(m) * 100).toFixed(2)}%`]));
  const size = (m) => ((m * 6) / 8 < 1024 ? `${(m * 6) / 8}바이트` : `${(m * 6) / 8 / 1024}KB`);
  assert.deepEqual(rowsOf('칸을 늘리면').map((r) => r[1]), [1024, 4096, 16_384, 65_536].map(size));
  const people = Math.round(VISITORS * 0.0081);
  says(`20만 명이면 표준 오차는 ${comma(people)}명`, `표준 오차 ${comma(people)}명만 해도 ${won(people * 100)}`, `표준 오차가 ${comma(people)}명, 광고비로 ${won(people * 100)}`);
  says(`30일 치가 ${(30 * DENSE_BYTES) / 1024}KB`, `세 배인 ${(standardError(REGISTERS) * 300).toFixed(1)}%`);
  // redis:8.4에서 20만 명을 넣은 키의 MEMORY USAGE
  const REDIS_KEY_BYTES = 14_358;
  const mib = (bytes) => (30_000 * bytes) / 1024 ** 2;
  says(`칸만 ${Math.round(mib(DENSE_BYTES))}MiB이고, 덧붙는 몫까지 ${Math.round(mib(REDIS_KEY_BYTES) / 10) * 10}MiB쯤`);
});

test('요청 다섯 건은 평균 세 대에 들른다', book, () => {
  assert.equal(Math.round(4 * (1 - (3 / 4) ** 5)), 3);
  says('다섯 번 보낸 손님은 평균 세 대');
});

test('오차가 퍼진 정도는 원고의 설명과 같다', book, () => {
  const beyond = (limit) => TRIALS.filter((t) => Math.abs(t.error) > limit).length / TRIALS.length;
  const within = 1 - beyond(standardError(REGISTERS));
  assert.ok(within > 0.63 && within < 0.75, `${within}`);
  assert.equal(Math.round(1 / beyond(0.01)), 6);
  assert.ok(beyond(0.02) >= 0.01 && beyond(0.02) <= 0.02, `${beyond(0.02)}`);
  // 천 번에 세 번은 정규분포에서 나온 값이다. 400번으로는 드물다는 것만 확인한다.
  assert.ok(beyond(3 * standardError(REGISTERS)) < 0.01);
  says('셋 중 둘꼴', '여섯 번에 한 번꼴', '백 번에 한두 번', '셋 중 한 번꼴');
});

test('겹친 손님을 빼서 구하면 양쪽으로 크게 어긋난다', book, () => {
  const overlaps = TRIALS.map((t) => t.overlap);
  const [low, high] = range(overlaps).map((n) => `${comma(n)}명`);
  assert.deepEqual(rowsOf('어림한 값으로'), [['가장 작게', low], ['실제', '10,000명'], ['가장 크게', high]]);
  const near = overlaps.filter((n) => Math.abs(n - 10_000) < 2000).length / overlaps.length;
  assert.ok(near > 0.6 && near < 0.72, `${near}`);
  says(`2천 명 안쪽으로 어긋난 것이 셋 중 둘꼴이었고, 크게는 ${low}이나 ${high}까지`);
});

test('요청을 뽑으면 크게 많아지고 손님을 뽑으면 비슷하다', book, () => {
  const pick = (id) => createHash('sha1').update(`pick${id}`).digest().readUInt32BE(0) % 100 === 0;
  const days = SEEDS.map((seed) => day(seed));
  const man = (digits) => (n) => (n / 10_000).toFixed(digits);
  says(`${spanOf(days.map(sampledByRequest), man(0)).replace('~', '만~')}만 명이 나왔습니다`);
  says(`${spanOf(days.map((d) => sampledByVisitor(d, pick)), man(1)).replace('~', '만~')}만 명이었습니다`);
});

test('작은 예: 같은 평균 550이 한 번은 작고 한 번은 크다', book, () => {
  const fast = Array(900).fill(100);
  const slow = (count) => Array(count).fill(1000);
  for (const [count, actual] of [[100, 1000], [5, 100]]) {
    assert.equal(average([percentile(fast, 0.99), percentile(slow(count), 0.99)]), 550);
    assert.equal(percentile([...fast, ...slow(count)], 0.99), actual);
  }
  says('평균은 550ms입니다', '평균도 550ms입니다', `905건 가운데 ${Math.ceil(905 * 0.99)}번째`, `${average([...fast, ...slow(100)])}ms가 나와`);
});

test('원고의 p99 표는 실습의 값과 같다', book, () => {
  const rows = [
    ['네 대가 비슷함', 'same'], ['느린 곳 10만 건', 'busySlow'], ['느린 곳 6,000건', 'lucky'],
    ['느린 곳 1,000건', 'idleSlow'], ['일부만 느림', 'fewSlow'],
  ].map(([label, name]) => {
    const found = [1, 2, 3].map((seed) => judge(world({ servers: CASES[name], seed })));
    const text = (key) => `${spanOf(found.map((f) => f[key]), (n) => comma(Math.round(n)))}ms`;
    return [label, text('averaged'), text('actual'), text('merged')];
  });
  assert.deepEqual(outputOf(1), rows);
  const first = judge(world({ servers: CASES.busySlow, seed: 1 }));
const [averaged, merged, actual] = [first.averaged, first.merged, first.actual].map(Math.round);
  says(`평균 낸 ${averaged}ms가`, `평균으로 ${averaged}ms이던 자리에 히스토그램으로 구한 ${merged}ms가`, `모두 정렬해 구한 ${actual}ms와도`);
});

test('히스토그램으로 구한 값은 구간 하나의 폭 안에서 맞는다', () => {
  for (const servers of Object.values(CASES)) for (const seed of [1, 2, 3]) {
    const { merged, actual } = judge(world({ servers, seed }));
    assert.ok(merged >= actual && merged <= actual * 1.1001, `${merged} ${actual}`);
  }
});

test('p99의 평균은 작게도 크게도 틀리고 우연히 맞기도 한다', () => {
  const ratio = (name) => { const r = judge(world({ servers: CASES[name], seed: 1 })); return r.averaged / r.actual; };
  assert.ok(ratio('busySlow') < 0.5);
  assert.ok(ratio('fewSlow') > 2 && ratio('idleSlow') > 2);
  assert.ok(Math.abs(ratio('lucky') - 1) < 0.1);
});

test('요청 수가 같으면 가중 평균도 평균과 같다', () => {
  const found = judge(world({ servers: CASES.busySlow, seed: 1 }));
  assert.equal(Math.round(found.weighted), Math.round(found.averaged));
});

test('Count-Min Sketch의 작은 예는 원고와 같다', book, () => {
  const rows = countRows(SALES);
  says(`두 줄 모두 겹쳐 ${smallest(rows, 15)}로`);
  assert.deepEqual(rowsOf('칸이 겹치면'), Object.entries(SALES).map(([id, sold]) => {
    const answer = smallest(rows, id);
    return [`${id}번`, `칸 ${id % 4}: ${rows[0][id % 4]}`, `칸 ${id % 3}: ${rows[1][id % 3]}`, answer === sold ? `${answer}, 맞음` : `${answer}, 실제 ${sold}`];
  }));
});

test('날짜별 키에는 연도와 만료가 있다', book, () => {
  const { source } = blocks('code').find((c) => c.title.includes('Redis'));
  assert.deepEqual(source.match(/visit:(last3:)?\d+/g).filter((key) => !/:\d{8}$/.test(key)), []);
  assert.ok(source.includes(`EXPIRE visit:20261227 ${32 * 86_400} NX`));
  assert.match(source, /EXPIRE \\\n {2}visit:last3:20261227 86400/);
  says('32일 뒤에 지웁니다');
});
