import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { merge } from './book-code.mjs';
import { gnuTemps } from './gnu-model.mjs';
import { mulberry32 } from './random.mjs';
import { pick, reconcile } from './reconcile.mjs';
import { externalSort, makeRuns, mergeSteps, plan } from './sorter.mjs';

const here = (name) => new URL(name, import.meta.url);
const CHAPTER = here('../../content/data-structures/06-external-sort.json');
const skip = !existsSync(CHAPTER);
const chapter = skip ? null : JSON.parse(readFileSync(CHAPTER, 'utf8'));
const raw = skip ? '' : readFileSync(CHAPTER, 'utf8');
const blocks = skip ? [] : chapter.sections.flatMap((s) => s.blocks);
const figure = (answers) => blocks.flatMap((b) => [b.figure, b.card?.figure]).find((f) => f?.answers === answers).diagram;
const says = (...parts) => parts.forEach((p) => assert.ok(raw.includes(p), `원고에 없음: ${p}`));
const text = (cell) => cell.text ?? cell;
const asc = (a, b) => a - b;
const TWELVE = [31, 8, 45, 12, 27, 3, 50, 19, 6, 38, 14, 22];
const MIB = 1048576;

const measured = readFileSync(here('./gnu-result.tsv'), 'utf8').trim().split('\n').slice(1).map((l) => {
  const [kind, memory, ways, files, bytes, readFiles, readBytes, first] = l.split('\t');
  return { kind, memory, ways: +ways, files: +files, bytes: +bytes, readFiles: +readFiles, readBytes: +readBytes, first: +first };
});
const width = (m) => Number.parseInt(m.kind, 10);
const input = (m) => 524_288 * width(m);
const runsOf = (m) => (m.first ? Math.ceil(input(m) / m.first) : 0);

test('숫자 열두 개: 묶음과 열두 번의 병합이 원고의 그림과 같다', { skip }, () => {
  const runs = makeRuns(TWELVE, 4, asc);
  const steps = mergeSteps(runs, asc);
  const [before, after] = figure('네 개씩 정렬하면 무엇이 달라질까?').states;
  assert.deepEqual(before.rows.map((r) => r.cells[0]), [0, 4, 8].map((i) => TWELVE.slice(i, i + 4).join(', ')));
  assert.deepEqual(after.rows.map((r) => r.cells.map(text)), runs.map((r) => [r.join(', '), String(r[0])]));
  const rows = figure('묶음 하나가 먼저 끝나면 어떻게 될까?').states.flatMap((s) => s.rows);
  const expected = steps.map((s) => [s.held.join(', '), String(s.out), s.read === undefined ? `묶음 ${s.run + 1} 끝` : String(s.read)]);
  assert.deepEqual(rows.map((r) => r.cells.map(text)), expected);
  assert.deepEqual(steps.map((s) => s.out), [...TWELVE].sort(asc));
});

test('둘씩 합치면 두 단계, 셋을 한 번에 합치면 한 단계다', () => {
  assert.equal(externalSort(TWELVE, { memory: 4, ways: 2, compare: asc }).passes, 2);
  assert.equal(externalSort(TWELVE, { memory: 4, ways: 3, compare: asc }).passes, 1);
});

test('100GB의 단계와 총량이 원고의 막대와 같다', { skip }, () => {
  const plans = [2, 16, 100].map((ways) => plan({ size: 100, memory: 1, ways }));
  assert.deepEqual(plans[0].counts, [100, 50, 25, 13, 7, 4, 2, 1]);
  assert.deepEqual(plans[1].counts, [100, 7, 1]);
  const rows = figure('100GB를 정렬하며 얼마나 읽고 쓸까?').rows;
  assert.deepEqual(rows.map((r) => r.value), plans.map((p) => p.moved));
  assert.deepEqual(rows.map((r) => r.display), plans.map((p) => `${p.moved.toLocaleString('en-US')}GB`));
  assert.deepEqual(rows.map((r) => Number(r.label.match(/(\d+)단계/)[1])), plans.map((p) => p.passes));
  assert.equal(plan({ size: 100, memory: 2, ways: 16 }).moved, plans[1].moved);
  says('100, 50, 25, 13, 7, 4, 2, 1로 일곱 단계');
});

test('GNU sort: 임시 파일의 수와 양이 소스를 따라간 계산과 같고, 쓴 만큼 읽는다', () => {
  assert.equal(measured.length, 28);
  for (const m of measured) {
    assert.deepEqual([m.files, m.bytes], [m.readFiles, m.readBytes]);
    if (!m.first) { assert.equal(m.files, 0); continue; }
    const count = runsOf(m);
    const runs = [...Array(count - 1).fill(m.first), input(m) - (count - 1) * m.first];
    const model = gnuTemps(runs, m.ways);
    assert.deepEqual([model.files, model.bytes], [m.files, m.bytes], JSON.stringify(m));
  }
});

test('줄마다 붙는 관리 정보는 스레드 하나에 48, 둘에 64, 여덟에 128바이트다', { skip }, () => {
  const extra = (m) => Math.round((Number.parseInt(m.memory, 10) * MIB) / (m.first / width(m)) - width(m));
  const by = (kind) => [...new Set(measured.filter((m) => m.first && m.kind === kind).map(extra))];
  assert.deepEqual([by('64B'), by('20B'), by('20B-스레드2'), by('20B-스레드8')], [[48], [48], [64], [128]]);
  says('스레드가 하나면 줄마다 48바이트, 여덟이면 128바이트', '관리 정보 48~128바이트');
});

test('원고의 실험 표는 잰 값과 같다', { skip }, () => {
  const { output } = blocks.find((b) => b.experiment).experiment;
  const rows = output.split('\n').slice(1).map((l) => l.split('\t'));
  const total = (m) => Math.round((2 * input(m) + m.bytes + m.readBytes) / MIB);
  assert.equal(rows.length, 6);
  for (const [memory, ways, runs, moved] of rows) {
    const found = measured.filter((m) => m.kind === '64B' && `${m.memory}iB` === memory && `${m.ways}개씩` === ways);
    assert.equal(found.length, 2);
    found.forEach((m) => assert.deepEqual([runs, moved], [runsOf(m) ? `${runsOf(m)}개` : '없음', `${total(m)}MiB`]));
  }
  assert.equal(plan({ size: 32, memory: 32 / 57, ways: 16 }).moved, 192);
  says('계산한 192MiB보다 적었습니다', '8개인데 15개가 나왔습니다');
});

test('관리 정보를 넣은 묶음의 수: 100바이트 줄 100GB와 20바이트 줄 20GB', { skip }, () => {
  const round = (n) => Math.round(n / 10) * 10;
  const range = (line) => [48, 128].map((extra) => round((1e9 * (line + extra)) / 2 ** 30));
  assert.deepEqual([range(100), range(20)], [[140, 210], [60, 140]]);
  says('140~210개쯤', '60~140개쯤', '--batch-size=256', '더해져 160GB입니다', '셋 이상 작아야', `한도가 ${256 + 3}는 돼야`);
  for (const n of [140, 210]) assert.equal(plan({ size: n, memory: 1, ways: 16 }).passes, 2);
  assert.equal(100 + 3 * 20, 160);
});

const SPACE = readFileSync(here('./gnu-space.tsv'), 'utf8').trim().split('\n').slice(1).map((l) => {
  const [memory, ways, size, temp, both, rss] = l.split('\t');
  return { memory, ways: +ways, size: +size, temp: +temp, both: +both, rss: +rss };
});
const space = (memory, ways) => SPACE.filter((m) => m.memory === memory && m.ways === ways);

test('임시 공간: 잰 최댓값이 모형과 맞고, 한 디스크면 늘 두 배까지 찬다', { skip }, () => {
  for (const m of SPACE.filter((x) => x.temp)) {
    const { first } = measured.find((x) => x.kind === '64B' && x.memory === m.memory && x.ways === m.ways);
    const count = Math.ceil(m.size / first);
    const model = gnuTemps([...Array(count - 1).fill(first), m.size - (count - 1) * first], m.ways).peak;
    assert.ok(m.temp <= model && m.temp > model * 0.99, JSON.stringify({ ...m, model }));
    assert.ok(m.both <= 2 * m.size && m.both > 1.99 * m.size, JSON.stringify(m));
  }
  const times = (memory, ways) => [...new Set(space(memory, ways).map((m) => (m.temp / m.size).toFixed(1)))];
  assert.deepEqual([times('4M', 16), times('1M', 16), times('1M', 2)], [['1.0'], ['1.3'], ['1.6']]);
  says('한 단계는 파일의 1.0배, 1MiB에 16개씩은 1.3배, 2개씩은 1.6배');
});

test('비워 둘 디스크: 100GB를 묶음 100개로, 번호만 20GB씩 두 파일', { skip }, () => {
  const temp = (ways) => gnuTemps(Array(100).fill(1), ways).peak;
  assert.deepEqual([temp(100), temp(16), temp(2)], [100, 116, 164]);
  const rows = figure('어느 디스크를 얼마나 비워 둘까?').rows.map((r) => r.cells.map(text));
  const two = [20, 2 * 20, 20 + 2 * 20];
  assert.deepEqual(rows, [[temp(100), 100, 200], [temp(16), 100, 200], two].map((r) => r.map((n) => `${n}GB`)));
  says('중간 묶음 하나가 16GB', '116GB까지', '2개씩이면 164GB', '정렬할 양의 **두 배**', '정렬할 양의 두 배 있나', '정렬할 양의 두 배를 비웁니다', '60GB만', '두 배인 400GB');
});

test('옵션보다 많이 쓴 메모리', { skip }, () => {
  const used = (ways) => [...new Set(space('1M', ways).map((m) => (m.rss / MIB).toFixed(1)))];
  assert.deepEqual([used(2), used(16)], [['2.5'], ['5.6']]);
  says('2개씩 합칠 때는 2.5MiB, 16개씩 합칠 때는 5.6MiB');
});

test('1초에 200MB라고 놓은 시간', { skip }, () => {
  const minutes = (gb) => Math.round((gb * 1000) / 200 / 60);
  assert.deepEqual([400, 600, 1600, 160].map(minutes), [33, 50, 133, 13]);
  says('1초에 200MB', '400GB는 33분, 600GB는 50분, 1,600GB는 2시간 13분', '50분이 아니라 13분');
});

test('정답과 설명, 다른 문단의 핵심 숫자', { skip }, () => {
  const { passes, counts, moved } = plan({ size: 100, memory: 1, ways: 16 });
  const right = chapter.predict.options.find((o) => o.correct);
  assert.equal(right.text, `${passes}단계`);
  assert.ok(right.why.includes(`${counts[0]}개가 ${counts[1]}개가`));
  assert.ok(chapter.predict.question.includes('100GB를 1GB씩') && chapter.predict.question.includes('16개씩'));
  const once = plan({ size: 100, memory: 1, ways: 100 }).moved;
  assert.ok(chapter.explain.answer.includes(`한 번에 다 합치면 ${once}GB, 16개씩 두 단계면 ${moved}GB`));
  says(`모두 **${once}GB**`, '100GB 파일 하나에 300GB', '쓰고 읽기 200GB', '오간 양은 300GB', `${1e9 / 200 / 1e4}만 건쯤`);
  const buffers = figure('메모리 1GB로 한꺼번에 합치면 버퍼는 얼마일까?').rows.map((r) => r.cells.map(text));
  assert.deepEqual(buffers, [100, 1000, 10_000].map((n) => [`${n.toLocaleString('en-US')}개`, `${1000 / n}MB`]));
});

test('애니메이션의 숫자는 표의 묶음, 병합 순서와 같다', { skip }, () => {
  const [, split, joined] = chapter.animation.states;
  const labels = (state, from, to) => state.events.filter((e) => e.from === from && e.to === to).map((e) => e.label);
  const runs = makeRuns(TWELVE, 4, asc);
  const steps = mergeSteps(runs, asc).slice(0, 3);
  assert.deepEqual(labels(split, 'f', 'm'), [0, 4, 8].map((i) => TWELVE.slice(i, i + 4).join(' ')));
  assert.deepEqual(labels(split, 'm', 'd'), runs.map((r) => r.join(' ')));
  assert.deepEqual(labels(joined, 'm', 'o'), steps.map((s) => String(s.out)));
  assert.deepEqual(labels(joined, 'd', 'm').slice(1), steps.map((s) => `묶음 ${s.run + 1}의 ${s.read}`));
});

test('두 파일의 대조표는 병합 순서와 같다', { skip }, () => {
  const words = { same: () => '같음', duplicate: (s) => `앞줄 ${s.last}과 같음: 중복`, onlyOurs: () => '우리만 있음', missing: () => '우리에게 없음' };
  const steps = reconcile([3, 8, 8, 14, 19], [3, 8, 12, 19]);
  const rows = steps.map((s) => [String(s.ad), String(s.our), words[s.verdict](s)]);
  assert.deepEqual(figure('앞줄 둘만 보고 어떻게 빠진 클릭을 찾을까?').rows.map((r) => r.cells.map(text)), rows);
});

test('중복이 섞여도 중복과 없는 번호를 정확히 한 번씩 찾는다', () => {
  const random = mulberry32(11);
  const list = (n) => Array.from({ length: n }, () => Math.floor(random() * 25)).sort(asc);
  for (let i = 0; i < 500; i += 1) {
    const [ads, ours] = [list(i % 30), list((i * 7) % 30)];
    const steps = reconcile(ads, ours);
    assert.deepEqual(pick(steps, 'duplicate'), [...new Set(ads.filter((n, at) => n === ads[at - 1]))]);
    assert.deepEqual(pick(steps, 'missing'), [...new Set(ads)].filter((n) => !ours.includes(n)));
  }
  assert.deepEqual(pick(reconcile([5, 5, 5], [7]), 'missing'), [5]);
});

test('100GB는 묶음이 100개든 50개든 실제 sort가 옮기는 양도 거의 같다', () => {
  const total = (count) => 200 + 2 * gnuTemps(Array(count).fill(100 / count), 16).bytes;
  assert.ok(Math.abs(total(100) / total(50) - 1) < 0.05, `${total(100)} ${total(50)}`);
});

test('견주는 방법에 따른 순서', { skip }, () => {
  const list = ['a', '9', 'B', '10'];
  const rows = figure('10, 9, B, a를 정렬하면 어떤 순서일까?').rows.map((r) => r.cells[0]);
  assert.deepEqual(rows, [[...list].sort().join(', '), [...list].sort((a, b) => a.localeCompare(b, 'en')).join(', '), ['10', '9'].sort(asc).join(', ')]);
});

const lines = async function* (list) { yield* list; };
test('책의 코드는 섞인 묶음과 빈 묶음, 같은 줄을 맞게 합친다', async () => {
  const random = mulberry32(3);
  for (const count of [0, 1, 2, 7, 100]) {
    const runs = Array.from({ length: count }, () => Array.from({ length: Math.floor(random() * 30) }, () => String(Math.floor(random() * 90) + 10)).sort());
    const out = [];
    for await (const line of merge(runs.map(lines))) out.push(line);
    assert.deepEqual(out, runs.flat().sort());
  }
});

test('같은 줄이면 앞 묶음의 것이 먼저 나온다', async () => {
  const pulled = [];
  const watch = async function* (name) { yield '7'; pulled.push(name); };
  for await (const line of merge([watch('앞'), watch('뒤')])) assert.equal(line, '7');
  assert.deepEqual(pulled, ['앞', '뒤']);
});

test('책에 실은 코드와 명령이 파일과 같다', { skip }, () => {
  const codes = blocks.filter((b) => b.code).map((b) => b.code.source);
  assert.equal(codes.length, 2);
  assert.ok(readFileSync(here('./book-code.mjs'), 'utf8').includes(codes[0]));
  assert.equal(readFileSync(here('./compare.sh'), 'utf8').trim(), codes[1]);
});

test('힙에 100개를 담으면 한 줄에 많아야 열두 번 비교한다', { skip }, () => {
  assert.equal(2 * Math.floor(Math.log2(100)), 12);
  says('여섯 층', '많아야 **열두 번**');
});
