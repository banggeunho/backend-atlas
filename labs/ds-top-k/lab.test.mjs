import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { topK } from './book-code.mjs';
import { expectedReplacements, fullSort, heapTop } from './count.mjs';
import { TopK } from './heap.mjs';
import { inputs } from './inputs.mjs';
import { ROUTES, askAgain, exactTop, isCertain, judge, mergeTops, sales } from './merge.mjs';

const CHAPTER = new URL('../../content/data-structures/05-top-k.json', import.meta.url);
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const says = (pattern) => assert.match(JSON.stringify(chapter()), pattern);
const figure = (answers) => chapter().sections.flatMap((s) => s.blocks).map((b) => b.figure).find((f) => f?.answers === answers).diagram;
const ids = (list) => list.map((x) => x.id);
const total = (h) => h.compares + h.finishing;
const pick3 = (list) => {
  const best = new TopK(3, (a, b) => a - b);
  return list.map((x) => { best.add(x); return [best.heap[0], best.replaced]; }).at(-1);
};

test('손으로 따라가는 예: 섞인 순서는 두 번, 커지는 순서는 네 번 바꾼다', () => {
  assert.deepEqual(pick3([5, 9, 2, 7, 8, 1, 6]), [7, 2]);
  assert.deepEqual(pick3([1, 2, 3, 4, 5, 6, 7]), [5, 4]);
});

test('맨 위를 바꾸면 작은 자식과 자리를 바꾸며 내려간다', () => {
  const best = new TopK(5, (a, b) => a - b);
  [20, 30, 25, 50, 40].forEach((x) => best.add(x));
  assert.deepEqual(best.heap, [20, 30, 25, 50, 40]);
  best.add(45);
  assert.deepEqual(best.heap, [25, 30, 45, 50, 40]);
});

test('20만 개에서 100개: 비교와 교체 횟수', () => {
  const { mixed, up, down } = inputs(200_000, 1);
  const seen = [mixed, up, down].map((items) => {
    const sort = fullSort(items, 100);
    const heap = heapTop(items, 100);
    assert.deepEqual(ids(sort.top), ids(heap.top));
    return [sort.compares, total(heap), heap.replaced];
  });
  assert.deepEqual(seen, [[3_258_462, 208_383, 741], [199_999, 2_493_682, 199_900], [199_999, 200_899, 0]]);
});

test('섞는 순서를 바꿔도 교체는 700~800번 안팎이고 기댓값은 760이다', () => {
  const replaced = [1, 2, 3, 4, 5].map((seed) => heapTop(inputs(200_000, seed).mixed, 100).replaced);
  assert.deepEqual([Math.min(...replaced), Math.max(...replaced)], [726, 766]);
  assert.equal(Math.round(expectedReplacements(200_000, 100)), 760);
});

test('k가 커지면 힙의 이점이 줄고 절반에서는 뒤집힌다', () => {
  const { mixed } = inputs(200_000, 1);
  assert.deepEqual([1000, 20_000, 100_000].map((k) => total(heapTop(mixed, k))), [298_670, 1_655_686, 3_899_528]);
});

const S1 = new Map([['A', 50], ['B', 40], ['C', 35]]);
const S2 = new Map([['D', 50], ['E', 40], ['C', 35]]);
test('작은 예: 두 서버 모두 3등인 C가 합계로는 1등이지만 빠진다', () => {
  assert.deepEqual(exactTop([S1, S2], 1), [{ id: 'C', sold: 70 }]);
  assert.ok(!ids(mergeTops([S1, S2], 2, 4)).includes('C'));
  assert.equal(isCertain([S1, S2], 2, 2), false);
  assert.equal(mergeTops([S1, S2], 3, 1)[0].id, 'C');
});

const range = (list) => [Math.min(...list), Math.max(...list)];
test('서버 4대의 상위 목록을 합친 결과', () => {
  const worlds = (route) => [1, 2, 3, 4, 5].map((seed) => sales({ products: 20_000, orders: 400_000, servers: 4, seed, route }));
  const leaning = worlds(ROUTES.leaning);
  const rows = [100, 160, 400, 1000].map((send) => {
    const found = leaning.map((w) => judge(w, send, 100));
    return [range(found.map((f) => f.missing)), range(found.map((f) => f.wrongCount))];
  });
  assert.deepEqual(rows, [[[1, 3], [97, 99]], [[1, 3], [89, 92]], [[1, 3], [26, 35]], [[0, 0], [0, 0]]]);
  worlds(ROUTES.byProduct).forEach((w) => assert.deepEqual([judge(w, 100, 100).missing, judge(w, 100, 100).wrongCount], [0, 0]));
});

test('확실하다고 판정한 목록은 진짜 상위 목록과 상품이 같다', () => {
  for (const route of Object.values(ROUTES)) for (const seed of [1, 2, 3, 4, 5]) {
    const world = sales({ products: 20_000, orders: 400_000, servers: 4, seed, route });
    for (const send of [100, 160, 400, 1000]) {
      const found = judge(world, send, 100);
      if (found.certain) assert.equal(found.missing, 0);
    }
  }
});

test('책의 코드는 전체 정렬과 같은 목록을 낸다', async () => {
  const { mixed, up, down } = inputs(3000, 7);
  const ties = mixed.map((x) => ({ id: x.id, sold: x.sold % 20 }));
  for (const items of [mixed, up, down, ties, mixed.slice(0, 40), []]) {
    assert.deepEqual(ids(await topK(items, 100)), ids(fullSort(items, 100).top));
  }
});

test('책에 실은 코드와 파일이 같다', { skip: !existsSync(CHAPTER) }, () => {
  const { sections } = JSON.parse(readFileSync(CHAPTER, 'utf8'));
  const code = sections.flatMap((s) => s.blocks).map((b) => b.code?.source ?? '').find((s) => s.includes('const topK'));
  assert.ok(readFileSync(new URL('./book-code.mjs', import.meta.url), 'utf8').includes(code));
});

const chapterRows = (index) => {
  const { sections } = JSON.parse(readFileSync(CHAPTER, 'utf8'));
  const output = sections.flatMap((s) => s.blocks).filter((b) => b.experiment)[index].experiment.output;
  return output.split('\n').slice(1).map((line) => line.split('\t'));
};

test('책의 비교 횟수 표는 모형의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const text = (n) => n.toLocaleString('en-US');
  const { mixed, up, down } = inputs(200_000, 1);
  const rows = [['섞인 순서', mixed], ['점점 커짐', up], ['점점 작아짐', down]].flatMap(([name, items]) => {
    const heap = heapTop(items, 100);
    return [[name, '전체 정렬', text(fullSort(items, 100).compares), '-'], [name, '힙', text(total(heap)), text(heap.replaced)]];
  });
  assert.deepEqual(chapterRows(0), rows);
});

test('책의 병합 표는 모형의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const worlds = [1, 2, 3, 4, 5].map((seed) => sales({ products: 20_000, orders: 400_000, servers: 4, seed, route: ROUTES.leaning }));
  const text = ([low, high]) => (low === high ? `${low}개` : `${low}~${high}개`);
  const rows = [100, 160, 400, 1000].map((send) => {
    const found = worlds.map((w) => judge(w, send, 100));
    return [`${send.toLocaleString('en-US')}개`, text(range(found.map((f) => f.missing))), text(range(found.map((f) => f.wrongCount)))];
  });
  assert.deepEqual(chapterRows(1), rows);
});

test('문서가 한 서버에만 있으면 서버별 상위 두 개로 충분하다', () => {
  const one = new Map([['A', 50], ['B', 40], ['C', 35]]);
  const two = new Map([['D', 45], ['E', 30]]);
  assert.deepEqual(ids(mergeTops([one, two], 2, 2)), ['A', 'D']);
  assert.deepEqual(ids(exactTop([one, two], 2)), ['A', 'D']);
});

const WORLDS = (route) => [1, 2, 3, 4, 5].map((seed) => sales({ products: 20_000, orders: 400_000, servers: 4, seed, route }));

test('목록을 더 받고 남은 상품을 되물으면 진짜 상위 목록과 같다', () => {
  for (const route of Object.values(ROUTES)) for (const world of WORLDS(route)) {
    assert.deepEqual(askAgain(world, 100, 100).top, exactTop(world, 100));
  }
  assert.deepEqual(askAgain([S1, S2], 2, 2).top, exactTop([S1, S2], 2));
});

test('빈 서버와 k보다 적은 상품도 센다', async () => {
  const few = [new Map([['A', 3], ['B', 1]]), new Map()];
  assert.deepEqual(judge(few, 5, 100), { missing: 0, wrongCount: 0, certain: true });
  assert.deepEqual(judge([new Map(), new Map()], 5, 100), { missing: 0, wrongCount: 0, certain: true });
  assert.deepEqual(askAgain(few, 1, 100).top, exactTop(few, 100));
  assert.deepEqual(await topK([{ id: 1, sold: 1 }], 0), []);
});

test('책 본문의 비교와 교체 횟수', { skip: !existsSync(CHAPTER) }, () => {
  const { mixed, up } = inputs(200_000, 1);
  const [sorted, heap] = [fullSort(mixed, 100).compares, total(heapTop(mixed, 100))];
  const worst = total(heapTop(up, 100));
  const man = (n) => Math.round(n / 1e4);
  says(new RegExp(`\\*\\*${man(sorted)}만 번\\*\\*을 비교`));
  says(new RegExp(`힙이 ${Math.round(sorted / heap)}분의 1쯤만 비교`));
  assert.equal(Math.round(worst / 199_999), 12);
  says(/거꾸로 힙이 열두 배/);
  says(new RegExp(`약 ${Math.round(expectedReplacements(200_000, 100))}번`));
  const [k1, k2, k3] = [1000, 20_000, 100_000].map((k) => man(total(heapTop(mixed, k))));
  says(new RegExp(`1,000개를 고르면 ${k1}만 번, 2만 개면 ${k2}만 번`));
  says(new RegExp(`\\*\\*${k3}만 번\\*\\*으로 전체 정렬보다`));
});

test('책의 막대그림은 모형의 값과 같다', { skip: !existsSync(CHAPTER) }, () => {
  const { mixed, up, down } = inputs(200_000, 1);
  const { states } = figure('입력 순서에 따라 어느 쪽이 덜 비교할까?');
  const counted = [mixed, up, down].map((items) => [fullSort(items, 100).compares, total(heapTop(items, 100))]);
  assert.deepEqual(states.map((s) => s.rows.map((r) => r.value)), counted);
  assert.deepEqual(states.map((s) => s.rows.map((r) => r.display)), counted.map((row) => row.map((n) => `약 ${Math.round(n / 1e4)}만 번`)));
});

test('책의 힙 그림은 구현이 맨 위를 바꾼 앞뒤와 같다', { skip: !existsSync(CHAPTER) }, () => {
  const { nodes, states } = figure('맨 위를 바꾼 뒤 힙은 몇 번만 비교할까?');
  const seen = (changed) => nodes.map((n) => Number(changed[n.id]?.label ?? n.label));
  const best = new TopK(5, (a, b) => a - b);
  [20, 30, 25, 50, 40].forEach((x) => best.add(x));
  assert.deepEqual(seen({}), best.heap);
  best.add(45);
  assert.deepEqual(seen(states.at(-1).nodes), best.heap);
});

test('책의 합산 예와 되묻기의 숫자', { skip: !existsSync(CHAPTER) }, () => {
  const { states } = figure('상위 두 개씩만 보내면 누가 빠질까?');
  const cell = (c) => c.text ?? c;
  const shown = states[1].rows.map((r) => r.cells.map((c) => parseInt(cell(c), 10)));
  const real = ['A', 'B', 'C', 'D', 'E'].map((id) => [S1, S2].map((s) => s.get(id) ?? 0)).map(([a, b]) => [a, b, a + b]);
  assert.deepEqual(shown, real);
  const last = [S1, S2].map((s) => [...s.values()].sort((a, b) => b - a)[1]);
  says(new RegExp(`${last[0]} \\+ ${last[1]} = ${last[0] + last[1]}개까지 가능`));
  const asked = WORLDS(ROUTES.leaning).map((w) => askAgain(w, 100, 100));
  assert.deepEqual([...new Set(asked.map((a) => a.send))], [200]);
  says(new RegExp(`서버마다 200개를 받고 많아야 ${Math.max(...asked.map((a) => a.asked))}개 상품`));
});
