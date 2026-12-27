import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allText, chapter, code, experiments, figure, numbers, rowsOf, textOf } from './chapter.mjs';
import { CATEGORIES, canMove, climbWithoutRecord, explore, layered, moved, order, sortTasks } from './graph.mjs';
import { pathOf } from './walk.mjs';

const pg = JSON.parse(readFileSync(new URL('./pg-result.json', import.meta.url)));
const cellsOf = (row) => row.cells.map(textOf);
const stateOf = (diagram, id) => diagram.states.find((s) => s.id === id);
const broken = moved('아우터', '패딩');
const childrenOf = (parents) => new Map([...parents.keys()].map((id) => [id, [...parents].filter(([, p]) => p === id).map(([c]) => c)]));
const reaches = (children, from, to, seen = new Set()) => {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return children.get(from).some((next) => reaches(children, next, to, seen));
};
const parentsOf = (parents) => new Map([...parents].map(([id, p]) => [id, p === null ? [] : [p]]));

test('방문 기록: 순환에서 멈추고 정상에서는 끝까지 간다', () => {
  assert.deepEqual(pathOf('롱패딩', CATEGORIES), { path: ['롱패딩', '패딩', '아우터', '의류'], cycleAt: null });
  assert.deepEqual(pathOf('롱패딩', broken), { path: ['롱패딩', '패딩', '아우터'], cycleAt: '패딩' });
  assert.equal(climbWithoutRecord('롱패딩', broken, 1_000_000).finished, false);
  assert.equal(climbWithoutRecord('롱패딩', CATEGORIES, 100).visits, 4);
  assert.deepEqual(pathOf('자신', new Map([['자신', '자신']])), { path: ['자신'], cycleAt: '자신' });
});

test('본문의 코드는 실험에 쓴 코드와 같다', () => {
  const book = new Function(`${code('부모를 따라 올라가며 순환 찾기')}\nreturn pathOf;`)();
  for (const parents of [CATEGORIES, broken]) {
    for (const id of parents.keys()) assert.deepEqual(book(id, parents), pathOf(id, parents));
  }
});

test('원고의 추적 표는 실제로 지나는 순서와 같다', () => {
  const diagram = figure('롱패딩에서 올라가며 보는 카테고리와 방문 기록');
  const { path, cycleAt } = pathOf('롱패딩', broken);
  const seen = diagram.rows.map(cellsOf);
  [...path, cycleAt].forEach((id, i) => {
    assert.ok(seen[i][0].startsWith(id));
    assert.equal(seen[i][1], path.slice(0, i).join(', ') || '없음');
  });
});

test('부모가 없는 곳에서 내려가면 끝나지만 세 카테고리가 빠진다', () => {
  const children = childrenOf(broken);
  const reached = ['의류', '신발'].flatMap((root) => order(children, root, 'bfs').visited);
  assert.deepEqual([...broken.keys()].filter((id) => !reached.includes(id)), ['아우터', '패딩', '롱패딩']);
});

test('실험 1: 원고의 횟수가 다시 센 값과 같다', () => {
  const cases = [
    [parentsOf(broken), '롱패딩'], [childrenOf(CATEGORIES), '의류'], [layered(10), 'root'], [layered(20), 'root'],
  ];
  rowsOf(experiments[0].output).forEach(([, size, ...cells], i) => {
    const [graph, start] = cases[i];
    assert.equal(Number(size), explore(graph, start, { record: 'all' }).kinds);
    ['none', 'path', 'all'].forEach((record, j) => {
      const got = explore(graph, start, { record, limit: 5_000_000 });
      assert.equal(cells[j], got.finished ? got.visits.toLocaleString('en') : '끝나지 않음');
    });
  });
});

test('겹치는 묶음의 그림: 다섯 곳을 일곱 번, 본 것을 모두 적으면 다섯 번', () => {
  const graph = layered(2);
  assert.deepEqual(['none', 'path', 'all'].map((record) => explore(graph, 'root', { record }).visits), [7, 7, 5]);
  const drawn = figure('두 기획전이 같은 묶음 두 개를 함께 쓰는 구조').states
    .map((s) => Object.values(s.nodes).reduce((sum, n) => sum + numbers(n.sub)[0], 0));
  assert.deepEqual(drawn, [7, 7, 5]);
});

test('깊이 제한 표: 순환과 깊은 정상을 구분하지 못한다', () => {
  const deep = new Map(Array.from({ length: 12 }, (_, i) => [i, i === 11 ? null : i + 1]));
  const rows = figure('깊이 제한과 방문 기록이 돌려주는 결과').rows.map((r) => cellsOf(r).map((c) => numbers(c)[0]));
  const got = [['롱패딩', CATEGORIES], ['롱패딩', broken], [0, deep]]
    .map(([id, parents]) => [climbWithoutRecord(id, parents, 10).visits, pathOf(id, parents).path.length]);
  assert.deepEqual(rows, got);
});

test('너비 우선과 깊이 우선의 순서', () => {
  const tree = new Map([['전체', ['의류', '신발']], ['의류', ['아우터']], ['신발', ['부츠']], ['아우터', ['패딩']], ['패딩', []], ['부츠', []]]);
  const rows = figure('같은 카테고리를 두 순서로 보기').rows.map(cellsOf);
  ['bfs', 'dfs'].forEach((how, i) => assert.deepEqual(rows.map((r) => r[i]), order(tree, '전체', how).visited));
});

test('위상 정렬: 순서와, 순환이 있을 때 남는 작업', () => {
  const tasks = ['상품 모으기', '재고 모으기', '가격 계산', '검색 문서', '완료 알림'];
  const needs = [['가격 계산', '상품 모으기'], ['검색 문서', '가격 계산'], ['검색 문서', '재고 모으기'], ['완료 알림', '검색 문서']];
  const diagram = figure('다섯 작업을 차례로 세우는 표');
  assert.deepEqual(sortTasks(tasks, needs), { done: stateOf(diagram, 'ok').rows.map((r) => r.label), stuck: [] });
  const { stuck } = sortTasks(tasks, [...needs, ['가격 계산', '검색 문서']]);
  assert.deepEqual(stuck, stateOf(diagram, 'cycle').rows.filter((r) => cellsOf(r)[1] === '못 꺼냄').map((r) => r.label));
});

test('저장 전 검사: 순환이 없던 표에서는 새 부모의 위만 봐도 모든 순환을 막는다', () => {
  const ids = [...CATEGORIES.keys()];
  const hasCycle = (parents) => ids.some((id) => pathOf(id, parents).cycleAt !== null);
  for (const id of ids) {
    for (const parent of [null, ...ids]) {
      assert.equal(canMove(id, parent, CATEGORIES), !hasCycle(moved(id, parent)), `${id} → ${parent}`);
    }
  }
});

test('두 사람이 동시에 옮기면 두 검사를 모두 통과하고 순환이 생긴다', () => {
  assert.ok(canMove('의류', '부츠', CATEGORIES) && canMove('신발', '아우터', CATEGORIES));
  const first = moved('의류', '부츠');
  assert.equal(canMove('신발', '아우터', first), false);
  assert.notEqual(pathOf('의류', moved('신발', '아우터', first)).cycleAt, null);
});

test('재귀 함수는 순환에서 RangeError로 끝난다', () => {
  const up = (id) => (id === null ? [] : [id, ...up(broken.get(id))]);
  assert.throws(() => up('롱패딩'), { name: 'RangeError', message: 'Maximum call stack size exceeded' });
});

test('경로를 저장하면 옮길 때 세 줄을 고친다', () => {
  const rows = stateOf(figure('아우터를 신발 아래로 옮길 때 고칠 줄'), 'path').rows;
  const after = moved('아우터', '신발');
  for (const row of rows) {
    const paths = [CATEGORIES, after].map((parents) => pathOf(row.label, parents).path.reverse().join(' / '));
    assert.deepEqual(cellsOf(row), paths);
  }
  assert.equal(pg['ltree: 아우터를 신발 아래로'].split('\n').length, rows.length);
});

test('원고의 SQL은 PostgreSQL에서 실행한 SQL과 같다', () => {
  assert.deepEqual(pg.sql, {
    up: code('순환에서 멈추는 경로 조회 (PostgreSQL)'),
    move: code('락을 얻은 뒤 검사하고 옮기기'),
    find: code('순환에 든 카테고리 모두 찾기'),
  });
});

test('PostgreSQL의 결과가 본문의 설명과 같다', () => {
  const timeout = /statement timeout/;
  assert.equal(pg['순환: 200줄만 받아 보기'], '200\t3');
  assert.equal(chapter.situation.facts[2].value, '200줄에 3가지');
  assert.match(pg.CYCLE, /4\t3\t패딩\tt$/);
  assert.equal(pg['순환에 든 카테고리 찾기'], '2\n3');
  assert.match(pg['순환: LIMIT이 있어도 정렬하면 끊김'], timeout);
  assert.match(pg['UNION으로 바꾼 경로 조회(깊이 포함)'], timeout);
  assert.match(pg['순환: 임시 파일 한도 20MB'], /temp_file_limit/);
  assert.deepEqual(['CYCLE', 'UNION'].map((k) => numbers(pg[`겹치는 묶음 10층: ${k}`])[0]), [2047, 21]);
  assert.equal(pg['제한 시간의 기본값'], '0\n-1\nread committed');
  assert.equal(pg['거절 뒤의 표'], '1>- 2>1 3>2 4>3 5>- 6>5');
  assert.equal(pg['허용 뒤의 표'], '1>- 2>5 3>2 4>3 5>- 6>5');
});

test('실험 2: 되풀이한 결과가 한 가지뿐이고 원고의 표와 같다', () => {
  const runs = ['검사만', '두 행 락', '락 하나'];
  const rows = rowsOf(experiments[1].output);
  assert.equal(rows.length, runs.length);
  rows.forEach(([, ...cells], i) => {
    const measured = Object.entries(pg[`동시에: ${runs[i]}`]);
    assert.deepEqual(measured.map(([kind]) => kind), [cells.join(' / ')]);
    assert.ok(measured[0][1] > 1);
  });
});

test('SERIALIZABLE은 되풀이해도 늘 한쪽이 40001로 끝난다', () => {
  const measured = pg['동시에: 검사만, SERIALIZABLE'];
  assert.deepEqual(Object.keys(measured), ['성공 / 오류 40001 / 없음']);
  assert.ok(measured['성공 / 오류 40001 / 없음'] > 1);
});

test('본문의 옮기기 SQL은 동시에 실행해도 막고, 락과 검사를 합치면 뚫린다', () => {
  assert.equal(pg['본문의 옮기기: 동시에'].cycle, false);
  assert.equal(pg['락과 검사를 한 SQL로: 동시에'].cycle, true);
  assert.match(pg['본문의 옮기기: 없는 부모'], /23503/);
});

test('진단 쿼리는 길이 겹치는 표에서도 끝나고, 순환이 있으면 그 항목만 찾는다', () => {
  assert.equal(pg['진단 쿼리: 겹치는 20층'], '');
  const looped = layered(20);
  looped.set('20a', ['root']);
  const backToSelf = [...looped.keys()].filter((id) => looped.get(id)
    .some((child) => reaches(looped, child, id)));
  assert.equal(pg['진단 쿼리: 겹치는 20층에 순환을 더함'], backToSelf.length);
});

test('진단 쿼리의 중간 결과: 일렬이면 N(N-1)/2줄, 한 곳에서만 출발하면 항목 수를 넘지 않는다', () => {
  const pairsOf = (n) => (n * (n - 1)) / 2;
  const counted = (n) => {
    const parents = new Map(Array.from({ length: n }, (_, i) => [i, i === 0 ? null : i - 1]));
    return [...parents.keys()].reduce((sum, id) => sum + pathOf(id, parents).path.length - 1, 0);
  };
  for (const n of [1, 2, 7, 50]) assert.equal(counted(n), pairsOf(n));
  assert.equal(Number(pg['진단 쿼리: 일렬 1,000개의 중간 결과']), pairsOf(1000));
  assert.equal(Number(pg['진단 쿼리: 1,000개가 한 순환일 때의 중간 결과']), 1000 ** 2);
  assert.deepEqual(pg['진단 쿼리: 한 곳에서만 출발'], ['0', '']);
  const billions = Math.round(pairsOf(100_000) / 1e8);
  assert.ok(allText.includes(`천 개면 ${pairsOf(1000).toLocaleString('en')}줄, 10만 개면 약 ${billions}억 줄`));
});

test('구성도의 세 상태는 옮긴 뒤의 부모와 같다', () => {
  const diagram = figure('의류와 신발을 동시에 옮길 때 부모를 가리키는 연결');
  const nameOf = (id) => diagram.nodes.find((n) => n.id === id).label;
  const one = moved('의류', '부츠');
  const states = { before: CATEGORIES, one, both: moved('신발', '아우터', one) };
  for (const [id, parents] of Object.entries(states)) {
    const state = stateOf(diagram, id);
    const shown = diagram.edges.filter((e) => !state.edges[e.id]?.hidden).map((e) => [nameOf(e.from), nameOf(e.to)]);
    const ids = diagram.nodes.map((n) => n.label);
    assert.deepEqual(shown.sort(), ids.filter((n) => parents.get(n)).map((n) => [n, parents.get(n)]).sort());
    for (const node of diagram.nodes) {
      const parent = parents.get(node.label);
      assert.equal(state.nodes?.[node.id]?.sub ?? node.sub, parent ? `부모: ${parent}` : '부모 없음');
    }
  }
});

// 문장 속 숫자는 계산하거나 실행한 값으로 문장을 만들어 원고에 있는지 본다.
test('글 속의 숫자와 결론이 실험값과 같다', () => {
  const [[total, kinds], [deepCycle], [deepUnion]] = ['순환: 200줄만 받아 보기', '겹치는 묶음 10층: CYCLE', '겹치는 묶음 10층: UNION']
    .map((k) => numbers(pg[k]));
  const names = { 2: '아우터', 3: '패딩' };
  const words = ['영', '한', '두', '세', '네', '다섯', '여섯', '일곱'];
  const cycleRows = pg.CYCLE.split('\n').map((l) => l.split('\t'));
  const depths = cycleRows.filter(([, , name]) => name === '패딩').map(([depth]) => depth);
  const small = ['none', 'path', 'all'].map((record) => explore(layered(2), 'root', { record }).visits);
  const lines = [
    `조회 결과를 ${total}줄에서 끊어 받아 보니 서로 다른 카테고리는 ${words[kinds]} 가지뿐`,
    `쓰니 ${deepCycle.toLocaleString('en')}줄이 나왔고, 번호만 뽑아 \`UNION\`으로 이으니 ${deepUnion}줄`,
    `깊이가 ${depths[0]}와 ${depths[1]}로 달라`,
    `${words[cycleRows.length]}째 줄에 패딩이`.replace('네째', '넷째'),
    `순환에 든 것은 ${pg['순환에 든 카테고리 찾기'].split('\n').map((id) => names[id]).join('와 ')}`,
    `경로 조회에서 ${cycleRows.find((row) => row.at(-1) === 't')[2]}이 순환으로`,
    `자신까지 ${(10_000 + 1).toLocaleString('en')}줄`,
    `기본값이 ${pg['제한 시간의 기본값'].split('\n')[0]}이라 **꺼져 있습니다**`,
    `**${words[pg['ltree: 아우터를 신발 아래로'].split('\n').length]} 줄**을 고칩니다`,
    `${words[layered(2).size]} 곳을 ${words[small[0]]} 번 봅니다`,
    `그대로 ${words[small[1]]} 번입니다`,
    `${words[small[2]]} 번이면 됩니다`,
    `${words[pathOf('롱패딩', CATEGORIES).path.length]} 번이면 됐습니다`,
    `${words[CATEGORIES.size]} 개뿐이라 많아야 ${words[CATEGORIES.size]} 번`,
    '순환을 막은 것은 모두가 함께 쓰는 락 하나입니다',
    '`READ COMMITTED`는 SQL을 시작할 때마다',
    'PostgreSQL 14부터 쓸 수 있습니다',
  ];
  for (const line of lines) assert.ok(allText.includes(line), line);
});

test('연습 문제: 기준을 위에서부터 물으면 사례마다 가장 알맞은 답이 나온다', () => {
  const answers = [
    ['고칠 수 없는', 'seen'], ['정해진 깊이까지만', 'depth'], ['훨씬 잦으면', 'path'], ['그 밖에는', 'save'],
  ];
  const { rule, cases } = chapter.practice;
  const at = answers.map(([question]) => rule.indexOf(question));
  assert.ok(at.every((pos, i) => pos >= 0 && (i === 0 || pos > at[i - 1])));
  const facts = [
    [/고칠 수 없/, 'seen'], [/단계까지만/, 'depth'], [/초당 수천 번/, 'path'], [/./, 'save'],
  ];
  for (const { label, conditions, judge } of cases) {
    const [, expected] = facts.find(([pattern]) => conditions.some((c) => pattern.test(c)));
    assert.equal(Object.entries(judge).find(([, j]) => j.fit === 'best')[0], expected, label);
  }
});
