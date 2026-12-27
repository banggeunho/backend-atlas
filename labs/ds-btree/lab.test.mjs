import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { appendTouched, compareSearch, insertAll } from './count.mjs';
import { levels, touchedLeaves } from './model.mjs';
import { measure } from './sqlite.mjs';
import { HALF, POSTGRES, Tree } from './tree.mjs';

const round = (x) => Math.round(x * 10) / 10;
const built = (keys) => {
  const tree = new Tree(3);
  keys.forEach((k) => tree.insert(k));
  return tree.layers();
};

test('64개에서 58을 찾는 손 계산: 다섯 번 비교하고 네 페이지를 읽는다', () => {
  const seen = [];
  let [low, high] = [1, 64];
  while (seen.at(-1) !== 58) {
    const mid = Math.floor((low + high) / 2);
    seen.push(mid);
    if (mid < 58) low = mid + 1;
    else high = mid - 1;
  }
  assert.deepEqual(seen, [32, 48, 56, 60, 58]);
  assert.deepEqual([...new Set(seen.map((n) => Math.ceil(n / 8)))], [4, 6, 7, 8]);
});

test('한 페이지에 담는 수에 따른 높이', () => {
  assert.deepEqual([2, 50, 300].map((per) => levels(1e8, per).length), [27, 5, 4]);
  assert.deepEqual(levels(1e8, 300), [333_334, 1_112, 4, 1]);
  assert.deepEqual([1e6, 1e7, 2.7e7, 1e8, 1e9, 8.1e9, 1e10].map((n) => levels(n, 300).length), [3, 3, 3, 4, 4, 4, 5]);
  assert.equal(Math.floor((8192 - 24 - 16) / (8 + 8 + 4)), 407);
  assert.equal(Math.floor((8192 - 24 - 16) / (8 + 104 + 4)), 70);
});

test('비교 횟수는 비슷하고 읽는 페이지만 다르다', () => {
  const rows = [1e4, 1e6, 1e8].map((size) => {
    const { array, tree } = compareSearch(size, 1);
    return [array.compares, tree.compares, array.pages, tree.pages].map(round);
  });
  assert.deepEqual(rows, [[13.4, 13.5, 5.1, 2], [20, 20.4, 11.6, 3], [26.7, 27.3, 18.3, 4]]);
});

const BEFORE = [[[40]], [[10, 20, 30], [40, 50]]];
const AFTER = [[[20, 40]], [[10, 15], [20, 30], [40, 50]]];
test('찬 잎에 15를 넣으면 뒤쪽 절반이 새 잎으로 가고 위 페이지에 20이 더해진다', () => {
  assert.deepEqual(built([10, 20, 30, 40, 50]), BEFORE);
  assert.deepEqual(built([10, 20, 30, 40, 50, 15]), AFTER);
});

const appended = (rule) => {
  const seen = Array.from({ length: 300 }, (_, i) => appendTouched(i + 1, 1000, rule));
  return [Math.min(...seen), Math.max(...seen)];
};
test('커지는 키 1,000건이 고치는 잎은 나누는 방법에 달렸다', () => {
  assert.deepEqual(appended(POSTGRES), [4, 5]);
  assert.deepEqual(appended(HALF), [6, 8]);
});

test('10만 건을 무작위로 넣는 동안 나눈 횟수는 190번에 한 번꼴이다', () => {
  const splits = [1, 2, 3].map((seed) => insertAll(100_000, seed).splits);
  assert.deepEqual(splits, [517, 521, 520]);
});

test('1,000건을 흩어 넣으면 거의 모두 다른 잎에 닿는다', () => {
  assert.equal(Math.round(touchedLeaves(333_334, 1000)), 999);
});

test('SQLite: 10만 건에서 세 층, 인덱스의 위층은 키를 함께 담는다', () => {
  const { pageSize, found } = measure(100_000);
  const of = (name, type) => found.find((f) => f.name === name && f.pagetype === type);
  assert.equal(pageSize, 4096);
  assert.equal(of('product', 'leaf').depth, 3);
  assert.equal(of('product_code', 'leaf').depth, 3);
  assert.equal(of('product', 'leaf').cells, 100_000);
  assert.equal(of('product_code', 'leaf').cells + of('product_code', 'internal').cells, 100_000);
});

const CHAPTER = new URL('../../content/data-structures/04-btree.json', import.meta.url);
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = () => chapter().sections.flatMap((s) => s.blocks);
const says = (pattern) => assert.match(JSON.stringify(chapter()), pattern);
const text = (n) => n.toLocaleString('en-US');
const figure = (answers) => blocks().map((b) => b.figure ?? b.card?.figure).find((f) => f?.answers === answers).diagram;
const chapterRows = (index) => {
  const { sections } = chapter();
  const output = sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.output;
  return output.split('\n').slice(1).map((line) => line.split('\t'));
};
const SIZES = [['1만', 1e4], ['100만', 1e6], ['1억', 1e8]];

test('책의 비교 표는 모형의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const rows = SIZES.flatMap(([name, size]) => {
    const { array, tree } = compareSearch(size, 1);
    return [[name, '이진 탐색', array.compares.toFixed(1), array.pages.toFixed(1)], [name, 'B-tree', tree.compares.toFixed(1), String(tree.pages)]];
  });
  assert.deepEqual(chapterRows(0), rows);
});

test('책의 SQLite 표는 dbstat의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const rows = [['1만', 1e4], ['10만', 1e5], ['100만', 1e6]].flatMap(([name, size]) => {
    const { found } = measure(size);
    return [['product', '테이블'], ['product_code', '코드 인덱스']].map(([tree, label]) => {
      const [upper, leaf] = ['internal', 'leaf'].map((type) => found.find((f) => f.name === tree && f.pagetype === type));
      return [name, label, String(leaf.depth), text(upper.pages), text(leaf.pages)];
    });
  });
  assert.deepEqual(chapterRows(1), rows);
});

test('책 본문의 높이와 크기는 계산값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const [leaves, second, third, root] = levels(1e8, 300);
  says(new RegExp(`${text(leaves)}장이 잎이고, 그 위는 ${text(second)}장, ${third}장, ${root}장`));
  says(new RegExp(`다 합쳐 ${text(second + third + root)}장, 약 ${Math.round((second + third + root) * 8192 / 1e6)}MB`));
  says(new RegExp(`꽉 채우면 ${Math.floor(8152 / 20)}개`));
  says(new RegExp(`116바이트가 되어 꽉 채워도 ${Math.floor(8152 / 116)}개`));
  says(new RegExp(`${1e8 / 50 / 1e4}만 장`));
  const heap = 1e8 / 40;
  says(new RegExp(`1억 개의 테이블은 ${heap / 1e4}만 장`));
  says(new RegExp(`약 ${Math.round((heap + heap / 300) / 1e4)}만 장`));
  says(new RegExp(`약 ${Math.ceil(1e4 / 300)}장`));
  says(new RegExp(`많아야 ${levels(1e8, 300).length + 1 + 20}장`));
});

test('책의 막대그림은 모형의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const heights = figure('한 페이지에 적게 담으면 몇 장을 더 읽을까?').rows.map((r) => r.value);
  assert.deepEqual(heights, [2, 50, 300].map((per) => levels(1e8, per).length));
  const touched = figure('1,000건을 넣을 때 잎 몇 장을 고칠까?').rows;
  const counted = [appended(POSTGRES)[1], appended(HALF)[1], Math.round(touchedLeaves(333_334, 1000))];
  assert.deepEqual(touched.map((r) => r.value), counted);
  assert.deepEqual(touched.map((r) => Number(r.display.match(/\d+/)[0])), counted);
  says(new RegExp(`1,000건이 약 ${counted[2]}장`));
  says(/너덧 장이면/);
  says(/여덟 장까지/);
});

test('책의 분할 그림은 작은 트리의 앞뒤와 같다', { skip: !existsSync(CHAPTER) }, () => {
  const { nodes, states } = figure('꽉 찬 잎에 15를 넣으면 무엇이 바뀔까?');
  const keys = (changed) => (id) => (changed[id]?.label ?? nodes.find((n) => n.id === id).label).split(' ').map(Number);
  const [before, after] = [keys({}), keys(states.at(-1).nodes)];
  assert.deepEqual([[before('r')], ['a', 'b'].map(before)], BEFORE);
  assert.deepEqual([[after('r')], ['a', 'n', 'b'].map(after)], AFTER);
});

test('책 본문의 분할 횟수와 SQLite 항목 수', { skip: !existsSync(CHAPTER) }, () => {
  const splits = [1, 2, 3].map((seed) => insertAll(100_000, seed).splits);
  const about = Math.round(splits.reduce((a, b) => a + b) / 3 / 10) * 10;
  says(new RegExp(`약 ${about}번 나뉘었습니다. ${Math.round(100_000 / about / 10) * 10}번에 한 번꼴`));
  const cells = (type) => measure(1e6).found.find((f) => f.name === 'product_code' && f.pagetype === type).cells;
  says(new RegExp(`잎에 ${text(cells('leaf'))}개, 위층에 ${text(cells('internal'))}개`));
});
