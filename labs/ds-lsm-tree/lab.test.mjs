import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compact, get } from './book-code.mjs';
import { slowed, styles } from './count.mjs';
import { KEYS, Leveled, SETTINGS, Tiered, run } from './model.mjs';
import { SmallStore, mergeFiles } from './small.mjs';

const here = (name) => new URL(name, import.meta.url);
const CHAPTER = here('../../content/data-structures/07-lsm-tree.json');
const skip = !existsSync(CHAPTER);
const raw = skip ? '' : readFileSync(CHAPTER, 'utf8');
const chapter = skip ? null : JSON.parse(raw);
const blocks = skip ? [] : chapter.sections.flatMap((s) => s.blocks);
const figure = (answers) => blocks.flatMap((b) => [b.figure, b.card?.figure]).find((f) => f?.answers === answers).diagram;
const experiments = blocks.flatMap((b) => b.experiment ?? []);
const table = (experiment) => experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
const says = (...parts) => parts.forEach((p) => assert.ok(raw.includes(p), `원고에 없음: ${p}`));
const text = (cell) => cell.text ?? cell;
const one = (n) => n.toFixed(1);

const example = () => {
  const store = new SmallStore(3);
  [[44, 9], [12, 9], [58, 9], [44, 10], [12, 10], [31, 10], [44, 11], [25, 11]].forEach(([k, v]) => store.put(k, v));
  store.remove(58);
  return store;
};
const shown = (entries) => entries.map(([k, v]) => (v === null ? `${k} 삭제` : String(k))).join(', ');

test('세 파일에 남은 값이 원고의 표와 같다', { skip }, () => {
  const { files } = example();
  const cell = (file, key) => {
    const found = file.find(([k]) => k === key);
    if (!found) return '–';
    return found[1] === null ? '삭제 표시' : `${found[1]}시`;
  };
  const { rows } = figure('같은 상품의 시각은 몇 군데에 남아 있을까?');
  assert.deepEqual(rows.map((r) => Number(r.label)), [...new Set(files.flat().map(([k]) => k))].sort((a, b) => a - b));
  rows.forEach((r) => assert.deepEqual(r.cells.map(text), files.map((f) => cell(f, Number(r.label)))));
});

test('44는 하나, 12는 둘, 없는 17은 셋을 본다', () => {
  const store = example();
  assert.deepEqual([44, 12, 17].map((k) => store.get(k).opened), [1, 2, 3]);
  assert.deepEqual(store.get(58), { value: null, opened: 1 });
});

test('삭제 표시를 일찍 버리면 58이 되살아난다', { skip }, () => {
  const { files: [newest, middle, oldest] } = example();
  const cases = {
    drop: [mergeFiles([newest, middle], true), oldest],
    keep: [mergeFiles([newest, middle], false), oldest],
    all: [mergeFiles([newest, middle, oldest], true)],
  };
  const answer = { drop: 9, keep: undefined, all: undefined };
  figure('삭제 표시를 일찍 버리면 어떻게 될까?').states.forEach(({ id, rows }) => {
    const [merged, left] = cases[id];
    assert.equal(text(rows[0].cells[0]), shown(merged));
    assert.equal(text(rows[1].cells[0]), left ? shown(left) : '함께 합쳐져 없음');
    assert.equal(get(new Map(), cases[id].map((f) => new Map(f)), 58), answer[id]);
    assert.equal(text(rows[2].cells[0]), answer[id] ? `${answer[id]}시, 되살아남` : '없음');
  });
  assert.equal([newest, middle, oldest].flat().length, 9);
  assert.equal(cases.all[0].length, 4);
  says('아홉 줄이었는데, 합치면 12, 25, 31, 44의 네 줄만');
});

test('책의 코드가 파일과 같고, 모형의 병합과 같은 결과를 낸다', { skip }, () => {
  const { code } = blocks.find((b) => b.code?.title.startsWith('새것부터'));
  assert.ok(readFileSync(here('./book-code.mjs'), 'utf8').includes(code.source));
  const { files } = example();
  const maps = files.map((f) => new Map(f));
  [true, false].forEach((withOldest) => assert.deepEqual([...compact(maps, withOldest)], mergeFiles(files, withOldest)));
  assert.equal(get(new Map([[12, 12]]), maps, 12), 12);
  assert.equal(get(new Map(), maps, 12), 10);
  assert.equal(get(new Map(), maps, 17), undefined);
});

test('병합 방법: 표의 값과 결론', { skip }, () => {
  const { leveled, tiered } = styles();
  const row = (name, r) => [name, `${one(r.amplification)}배`, `${one(r.hit)}개`, `${one(r.miss)}개`, `${one(r.space)}배`];
  assert.deepEqual(table(experiments[0]), [row('단계별', leveled), row('크기별', tiered)]);
  assert.ok(tiered.amplification < leveled.amplification / 2);
  assert.ok(tiered.hit > leveled.hit && tiered.miss > leveled.miss && tiered.space > leveled.space);
});

const pair = (options) => [new Leveled(), new Tiered()].map((store) => run({ store, ticks: 900, warm: 500, speed: () => 1e9, ...options }));

test('키의 수나 쏠림을 바꿔도 관계가 같다', () => {
  [{ space: 30_000 }, { space: 300_000 }, { keys: KEYS.hot }].forEach((options) => {
    const [leveled, tiered] = pair(options);
    assert.ok(tiered.amplification < leveled.amplification, JSON.stringify(options));
    assert.ok(tiered.hit > leveled.hit && tiered.miss > leveled.miss && tiered.space > leveled.space, JSON.stringify(options));
  });
});

test('키가 커지기만 하면 쓴 양의 순서가 뒤집힌다', { skip }, () => {
  const [leveled, tiered] = pair({ keys: KEYS.growing });
  assert.equal(one(leveled.amplification), '1.0');
  assert.ok(tiered.amplification > leveled.amplification);
  says('단계별이 쓴 양은 1.0배로');
});

test('키가 메모리 표 두 개에 다 들어가면 쓴 양의 순서가 뒤집힌다', { skip }, () => {
  const [leveled, tiered] = pair({ space: 2 * SETTINGS.table });
  assert.ok(tiered.amplification > leveled.amplification);
  says(`2,000개뿐이면 단계별이 ${one(leveled.amplification)}배, 크기별이 ${one(tiered.amplification)}배`);
});

test('8,200개면 병합이 밀리지 않고, 멈춘 시간의 비율은 오래 둘수록 커진다', { skip }, () => {
  const { leveled } = styles();
  assert.equal(Math.round((leveled.amplification - 1) * 10) * 100, 8200);
  const slow = (ticks, speed) => run({ store: new Leveled(), ticks, warm: 500, speed: (tick) => (tick < 500 ? 12_000 : speed) });
  assert.equal(slow(2500, 8200).l0Max, slow(900, 8200).l0Max);
  assert.ok(slow(2500, 3000).waited > slow(900, 3000).waited);
  says('약 8,200개가 필요합니다', '3,000개의 7%는 오래 둘수록 커졌습니다');
});

test('L0 최댓값에는 막 내려 아직 합치지 않은 파일까지 든다', () => {
  const store = new Leveled();
  assert.equal(run({ store, ticks: SETTINGS.trigger, warm: 0, speed: () => 1e9 }).l0Max, SETTINGS.trigger);
  assert.equal(store.l0.length, 0);
});

test('병합 속도: 표의 값, 늦추기 전에 두 배가 된 조회, 줄어든 쓰기 증폭', { skip }, () => {
  const speeds = [12_000, 6_000, 4_000, 3_000];
  const results = speeds.map(slowed);
  const rows = results.map((r, i) => [`${speeds[i].toLocaleString('en-US')}개`, `${r.l0Max}개`, `${one(r.hit)}개`, `${Math.round(r.waited * 100)}%`, `${one(r.amplification)}배`]);
  assert.deepEqual(table(experiments[1]), rows);
  assert.ok(results[1].l0Max < SETTINGS.slowdown && results[2].l0Max > SETTINGS.slowdown);
  assert.equal(Math.round(results[1].hit / results[0].hit), 2);
  results.slice(1).forEach((r, i) => assert.ok(r.amplification < results[i].amplification));
  says(`L0가 ${results[1].l0Max}개를 넘지 않아`, '**두 배**를 봤습니다', `${one(results[0].amplification)}배가 ${one(results[3].amplification)}배가 됐습니다`);
});

test('L0의 기준과 개수: 상황, 그림, 정답이 서로 맞는다', { skip }, () => {
  const { slowdown, stop, trigger } = SETTINGS;
  assert.deepEqual([trigger, slowdown, stop], [4, 20, 36]);
  const facts = Object.fromEntries(chapter.situation.facts.map((f) => [f.label, f.value]));
  const evening = Number.parseInt(facts['저녁의 L0 파일'], 10);
  assert.ok(evening > slowdown && evening < stop);
  assert.ok(facts['쓰기를 늦추는 기준'].includes(`${slowdown}개`));
  says(`L0 파일이 ${evening}개라서`, `${slowdown}개가 되면 쓰기를 **늦추고**, ${stop}개가 되면 **멈춥니다**`);
  const states = figure('쓰기가 세 배가 되면 어디에 쌓일까?').states;
  assert.deepEqual(states.map((s) => s.nodes.l.sub), [3, evening, stop].map((n) => `파일 ${n}개`));
  assert.deepEqual(states.map((s) => s.edges.rf.label), [3, evening, stop].map((n) => `${n}개를 봄`));
  assert.ok(chapter.predict.question.includes(`파일이 ${slowdown}개`));
  assert.equal(chapter.predict.options.find((o) => o.correct).text, `${slowdown + 2}개`);
});

test('쓰기 증폭 33배와 앱이 쓴 10MB', { skip }, () => {
  const total = 1 + 2 + 3 * 10;
  const rows = figure('앱이 10MB를 쓰면 누가 얼마나 쓸까?').rows.map((r) => text(r.cells[1]));
  assert.deepEqual(rows, ['10MB', '없음', '10MB', `${10 * (total - 1)}MB`]);
  says(`약 **${total}배**`, `1초에 ${10 * total}MB를 써야`);
});

test('카드와 연습의 계산', { skip }, () => {
  const cells = (answers) => figure(answers).rows.map((r) => r.cells.map(text));
  assert.deepEqual(cells('파일 20개가 겹치면 몇 개의 데이터를 뒤질까?'), [['20개', `평균 ${20 * 0.01}개`], ['20개', '20개']]);
  assert.deepEqual(cells('남은 작업 하나를 찾으려면 몇 줄을 지날까?').map(([all]) => all), [100, 100_000].map((n) => `${(n + 1).toLocaleString('en-US')}줄`));
  const disk = figure('전체를 합치는 동안 디스크는 얼마나 찰까?').rows;
  assert.deepEqual(disk.map((r) => [r.value, r.display]), [100, 200, 100].map((n) => [n, `${n}GB`]));
  assert.ok(experiments[0].setup.includes('키 10만 개') && experiments[0].setup.includes(`${SETTINGS.table.toLocaleString('en-US')}개`));
  assert.ok(experiments[1].setup.includes('표 400개'));
  says('초당 10만 번이 100번');
});

test('진단, 연습, 정답이 같은 세 지표를 본다', { skip }, () => {
  const [first, second] = blocks.find((b) => b.steps).steps;
  ['num-files-at-level0', 'estimate-pending-compaction-bytes', 'num-immutable-mem-table'].forEach((name) => assert.ok(first.look.includes(`rocksdb.${name}`), name));
  ['level-0 files', 'pending compaction bytes', 'immutable memtables'].forEach((cause) => assert.ok(second.judge.includes(`\`${cause}\``), cause));
  assert.ok(chapter.explain.answer.includes('L0 파일 수, 밀린 병합의 양, 내리지 못한 메모리 표를 함께'));
  says('**아래 단계의 병합**', '값이 **`null`**인 메시지');
});

test('애니메이션의 상품과 파일은 작은 예와 같다', { skip }, () => {
  const store = example();
  const [pile, merged] = chapter.animation.states;
  const keys = (file) => file.map(([k]) => k);
  const [third, second, first] = store.files.map(keys);
  assert.deepEqual([first, second, third], [[12, 44, 58], [12, 31, 44], [25, 44, 58]]);
  assert.equal(pile.events[0].label, '44, 12, 58');
  assert.ok(pile.captions[2].includes(`${second.join(', ')}를 봐서 파일 2`));
  const opened = (key) => [3, 2, 1].slice(0, store.get(key).opened).join(', ');
  const labels = pile.events.map((e) => e.label);
  assert.ok(labels.includes(`파일 ${opened(12)}`) && labels.includes(`파일 ${opened(17)}`));
  assert.ok(merged.events.some((e) => e.label === keys(mergeFiles(store.files, true)).join(', ')));
});
