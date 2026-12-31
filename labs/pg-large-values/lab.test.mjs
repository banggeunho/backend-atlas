import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const versions = ['19.0', '18.7'].map((version) => read(`observed-${version}.json`));
const [seen, older] = versions;
const chapter = read('../../content/postgresql/08-large-values.json');
const blocks = chapter.sections.map((section) => section.blocks);
const all = blocks.flat();
const n = (value) => Math.round(value).toLocaleString('en-US');
const text = (index) => blocks[index].filter((b) => b.text).map((b) => b.text).join('\n');
const card = (term) => all.find((b) => b.card?.term === term).card;
const cardFigure = (term) => card(term).figure.diagram;
const figure = (start) => all.find((b) => b.figure?.answers.startsWith(start)).figure.diagram;
const rows = (index) => blocks[index].find((b) => b.experiment).experiment.output.split('\n').slice(1).map((line) => line.split('\t'));
const cells = ({ rows: lines }) => lines.map((line) => line.cells.map((c) => c.text ?? c));
const size = ({ sizes }, fill, bytes) => sizes.find((s) => s.fill === fill && s.bytes === bytes);
const layout = ({ layouts }, name, bytes = 50000) => layouts.find((l) => l.name === name && l.bytes === bytes);
const found = ({ filters }, index, where) => filters.find((f) => f.index === index).found.find((f) => f.where === where);
const has = (where, ...parts) => parts.forEach((part) => assert.ok(where.includes(part), part));
const rounded = (value, unit) => n(Math.round(value / unit) * unit);
const [GIN, COLOR] = ['USING gin (attrs)', `((attrs->>'color'))`];
const big = size(seen, 'random', 50000);

test('상황의 접근 횟수가 관측값과 같다', () => {
  has(chapter.situation.story[2], `**${big.list.name}번**`, `**${big.list.color}번**`, `꺼낼 때도 ${big.list.whole}번`);
  assert.deepEqual(chapter.situation.facts.slice(1).map(({ value }) => value), [big.list.name, big.list.color, big.list.whole].map((count) => `${count}번 접근`));
  assert.equal(chapter.sections[0].title, `이름은 ${big.list.name}번, 색상은 ${big.list.color}번입니다`);
  const source = blocks[0].find((b) => b.code).code.source;
  assert.deepEqual([...source.matchAll(/접근 (\d+)번/g)].map(([, v]) => Number(v)), [big.list.name, big.list.color]);
  const more = big.list.color - big.list.name;
  has(text(0), `색상은 ${more}번을 더`);
  versions.forEach((run) => {
    const { heap, idx, toast, tidx } = run.wholeValue.touched;
    const whole = size(run, 'random', 50000);
    assert.equal(heap + idx, whole.list.name);
    assert.equal(heap + idx + toast + tidx, whole.list.color);
    assert.equal(toast / 20, Math.ceil(whole.toastPages / run.rows));
  });
  const { toast, tidx } = seen.wholeValue.touched;
  assert.deepEqual([tidx / 20, toast / 20, more / 20], [2, 6, 8]);
  has(text(0), '**여덟 번**');
  has(text(2), '인덱스 두 장과 조각이 든 여섯 장, 모두 **여덟 번**', `20개면 ${more}번`, `같은 ${big.list.name}번을 더해 ${big.list.color}번`);
});

test('압축해도 2KB를 넘는 값만 떼어 낸다', () => {
  versions.forEach((run) => run.sizes.forEach((s) => assert.equal(s.toastPages > 0, s.stored > 2000, `${run.version} ${s.fill} ${s.bytes}`)));
  assert.deepEqual([size(seen, 'random', 900).method, size(seen, 'random', 1750).method], ['없음', '없음']);
  assert.equal(Math.ceil(47_000 / 1996), 24);
  assert.equal(big.toastPages / seen.rows, 24 / 4);
  has(text(1), '**24조각**');
  has(text(2), '조각 24개', '6장에 나뉘어');
});

test('압축 카드의 크기는 압축 방법마다의 관측값이다', () => {
  assert.deepEqual([older.compression, seen.compression], ['pglz', 'lz4']);
  assert.deepEqual(cardFigure('TOAST의 기본 압축').columns, [older.compression, seen.compression]);
  assert.deepEqual(cells(cardFigure('TOAST의 기본 압축')), ['repeated', 'random'].map((fill) => [older, seen].map((run) => `${n(size(run, fill, 50000).stored)}B`)));
});

test('크기와 압축을 바꾼 실험 표가 관측값과 같다', () => {
  const cases = [size(seen, 'random', 900), size(seen, 'random', 4000), big, size(seen, 'repeated', 50000)];
  assert.deepEqual(rows(2).map((row) => row.slice(2)), cases.map(({ list }) => [`${list.name}번`, `${list.color}번`]));
  assert.deepEqual(rows(2).map((row) => row[1] === '떼어 냄'), cases.map(({ toastPages }) => toastPages > 0));
  assert.equal(rows(2)[3][1], `행 안, ${cases[3].stored}B`);
  assert.deepEqual(rows(2).map((row) => row[0].includes('줄어듦')), cases.map(({ method }) => method !== '없음'));
  versions.forEach((run) => run.sizes.forEach(({ list }) => assert.equal(list.whole, list.color)));
  has(blocks[2].find((b) => b.experiment).experiment.reading, `셋째 줄이 ${size(older, 'random', 50000).list.color}번`);
});

test('색상만 고쳐도 값 전체만큼 기록한다', () => {
  has(text(3), `가격만 고치면 약 ${rounded(big.wal.price, 100)}바이트`, `**${rounded(big.wal.color, 1000)}바이트**`, '170배쯤', `가격만 고쳐도 약 ${rounded(size(seen, 'random', 1750).wal.price, 100)}바이트`);
  assert.equal(Math.round(big.wal.color / big.wal.price / 10) * 10, 170);
  versions.forEach((run) => {
    const whole = size(run, 'random', 50000);
    assert.ok(whole.wal.color > whole.stored && whole.wal.price < 400);
    assert.ok(run.wholeValue.resaved > whole.stored, '내용이 같아도 함께 저장하면 전체를 쓴다');
    const { price, color } = run.wholeValue.afterCheckpoint;
    assert.equal(Math.round(color / price), 5);
    assert.ok(color - price > 2 * (whole.wal.color - whole.wal.price), '배수는 줄어도 차이는 커진다');
  });
  const { price, color } = seen.wholeValue.afterCheckpoint;
  const about = (value) => rounded(value, 100);
  const { body } = card('체크포인트 직후의 배수');
  assert.deepEqual(cells(cardFigure('체크포인트 직후의 배수')), [[about(big.wal.price), ...[big.wal.color, big.wal.color - big.wal.price].map((value) => rounded(value, 1000))], [price, color, color - price].map(about)]);
  has(body[0], `**약 ${Math.round(color / price)}배**`, `약 ${Math.round((big.wal.color - big.wal.price) / 1e4)}만 바이트에서 **약 ${Math.round((color - price) / 1e4)}만 바이트**`);
});

test('떼지 않은 값은 이름만 훑을 때의 페이지를 늘린다', () => {
  const names = [900, 1750, 4000, 50000].map((bytes) => size(seen, 'random', bytes).all.name);
  const { rows: bars } = figure('이름만 훑을 때');
  assert.deepEqual(bars.map(({ value }) => value), names);
  assert.deepEqual(bars.map(({ display }) => display), names.map((count) => `${count}번`));
  assert.equal(names[1] / names[3], 20);
  assert.equal(seen.rows / names[1], 4);
  has(text(4), `**${names[1]}장**`, `**${names[3]}장**`, `${names[1]}번이 ${layout(seen, 'table', 1750).all.name}번`, `여전히 ${layout(seen, 'split', 1750).all.name}번`);
});

test('담는 방법의 표와 팀의 선택이 관측값과 같다', () => {
  const row = (name) => { const l = layout(seen, name); return [`${l.listColor}번`, `약 ${rounded(l.wal, l.wal > 1000 ? 1000 : 10)}B`]; };
  assert.deepEqual(rows(5).map((line) => line.slice(1)), ['jsonb', 'column', 'split', 'team', 'table'].map(row));
  const [before, team] = ['jsonb', 'team'].map((name) => layout(seen, name));
  has(text(7), `${before.listColor}번에서 **${team.listColor}번**`, `약 ${rounded(before.wal, 1000)}바이트에서 약 ${rounded(team.wal, 10)}바이트`);
  versions.forEach((run) => ['column', 'split', 'table', 'team'].forEach((name) => assert.ok(layout(run, name).listColor === 3 && layout(run, name).wal < 400)));
});

test('새 앱의 저장 뒤에 옛 앱이 고친 값은 값 맞추기로 새 컬럼에 옮겨진다', () => {
  versions.forEach(({ migrated: { conflicted, onlyEmpty, aligned } }) => {
    assert.deepEqual(conflicted, ['first', 'first'], '옛 앱이 고친 뒤의 새 컬럼은 지난 값이다');
    assert.equal(onlyEmpty, 'first', '비어 있는 컬럼만 채우면 지난 값이 남는다');
    assert.deepEqual(aligned, { values: ['second', 'second'], different: 0, during: 2, lost: 0 });
  });
});

test('새 컬럼에만 쓴 뒤에는 값을 다시 맞추지 않고 옛 키만 지운다', () => {
  versions.forEach(({ migrated: { alignedLate, removed, listColor, wal } }) => {
    assert.equal(alignedLate, 'second', '늦게 맞추면 새 값을 옛 값으로 덮는다');
    assert.deepEqual(removed, { values: ['third', 'third'], left: 0, lost: 0 });
    assert.ok(listColor === 3 && wal < 400);
  });
});

test('옮기는 단계의 그림은 읽는 곳을 바꾸는 동안에도 두 곳에 쓴다', () => {
  const steps = cells(figure('단계마다 앱은'));
  assert.deepEqual(steps, [['옛 키', '옛 키'], ['두 곳', '옛 키'], ['두 곳', '옛 키'], ['두 곳', '새 컬럼'], ['새 컬럼', '새 컬럼'], ['새 컬럼', '새 컬럼']]);
  const writes = (where, target) => where === '두 곳' || where === target;
  steps.slice(1).forEach(([write, readFrom], i) => {
    const [writeBefore, readBefore] = steps[i];
    assert.ok(writes(write, readBefore), `${i + 2}단계의 앱은 앞 단계의 앱이 읽는 곳에도 쓴다`);
    assert.ok(writes(writeBefore, readFrom), `${i + 2}단계의 앱이 읽는 곳에 앞 단계의 앱도 쓴다`);
  });
});

test('SERIALIZE TEXT를 붙이면 떼어 둔 값을 읽는 몫이 따로 나온다', () => {
  versions.forEach((run) => {
    assert.equal(run.serialized.scan, run.wholeValue.shown);
    assert.equal(run.serialized.scan + run.serialized.output, size(run, 'random', 50000).list.whole);
  });
  has(blocks[7].find((b) => b.steps).steps[1].judge, 'SERIALIZE TEXT', '17부터', `${seen.serialized.output}번이 \`Serialization\` 아래`);
});

test('조건의 모양마다 쓰는 인덱스가 그림과 같다', () => {
  const contains = `attrs @> '{"color":"c7"}'`;
  const wheres = [contains, `attrs ? 'none'`, `attrs->>'color' = 'c7'`, `attrs->>'model' = 'M-777'`];
  const uses = (run, index) => wheres.map((where) => (found(run, index, where).index ? '씀' : '못 씀'));
  const drawn = cells(figure('어떤 조건이'));
  versions.forEach((run) => assert.deepEqual(drawn, uses(run, GIN).map((use, i) => [use, uses(run, COLOR)[i]])));
  versions.forEach((run) => {
    assert.equal(found(run, GIN, `attrs ? 'none'`).actual, 0);
    assert.equal(found(run, GIN, `attrs ? 'model'`).actual, 200_000);
    assert.equal(found(run, GIN, `attrs ? 'model'`).index, null);
    assert.ok(found(run, GIN, contains).buffers / found(run, null, contains).buffers > 0.95);
  });
  has(text(6), '거의 줄지 않았습니다');
});

test('식의 예상은 인덱스와 ANALYZE 뒤에 맞는다', () => {
  const where = `attrs->>'color' = 'c7'`;
  const [guess, known] = [null, COLOR].map((index) => found(seen, index, where));
  assert.equal(guess.expected, 200_000 * 0.005);
  has(card('식의 예상 행 수').body[0], `실제 ${n(guess.actual)}건`, `**${n(guess.expected)}건**`, '약 1만 건');
  assert.deepEqual(cardFigure('식의 예상 행 수').rows.map(({ value }) => value), [guess.expected, 10_000, guess.actual]);
  versions.forEach((run) => [found(run, COLOR, where), run.expression].forEach(({ expected }) => assert.ok(Math.abs(expected / known.actual - 1) < 0.15)));
});

test('EXPLAIN만 보면 떼어 둔 값을 읽는 몫이 빠진다', () => {
  versions.forEach(({ wholeValue }) => assert.equal(wholeValue.shown, 3));
  has(text(2), `**${seen.wholeValue.shown}번**으로 나옵니다`, `앞의 ${big.list.whole}번`);
  const { judge } = blocks[7].find((b) => b.steps).steps[1];
  has(judge, `${big.list.whole}번이 ${seen.wholeValue.shown}번`);
});

test('여러 자리에 되풀이해 적은 관측값이 모두 같다', () => {
  const raw = readFileSync(new URL('../../content/postgresql/08-large-values.json', import.meta.url), 'utf8');
  const places = [
    [`${Math.ceil(big.stored / 1996)}조각`, 4],
    [`${Math.ceil(big.stored / 1996)}개`, 7],
    [`${n(seen.rows)}개`, 3],
    [`${(size(seen, 'random', 1750).stored / 1000).toFixed(1)}KB`, 7],
    [`${Math.round(big.stored / 1000)}KB`, 1],
    [`${big.list.color}번`, 12],
    [`약 ${rounded(big.wal.color, 1000)}`, 2],
  ];
  places.forEach(([value, count]) => assert.equal(raw.split(new RegExp(`(?<![\\d,.])${value.replace(/[.+]/g, '\\$&')}`)).length - 1, count, value));
});
