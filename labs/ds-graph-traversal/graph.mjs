// 방문 기록이 없는 쪽은 상한에서 멈춘다.
export const climbWithoutRecord = (start, parentOf, limit) => {
  let id = start;
  let visits = 0;
  while (id !== null && visits < limit) {
    visits += 1;
    id = parentOf.get(id) ?? null;
  }
  return { visits, finished: id === null };
};

// 부모를 따라 위로 가다 옮길 카테고리를 만나면 거절한다. 이미 있던 순환을 만나도 멈춘다.
export const canMove = (id, newParent, parentOf) => {
  const seen = new Set();
  for (let at = newParent; at !== null; at = parentOf.get(at) ?? null) {
    if (at === id || seen.has(at)) return false;
    seen.add(at);
  }
  return true;
};

// 층마다 두 묶음이 있고, 위층의 묶음은 저마다 아래층의 두 묶음을 모두 담는다.
export const layered = (layers) => {
  const children = new Map([['root', layers ? ['1a', '1b'] : []]]);
  for (let n = 1; n <= layers; n += 1) {
    const next = n < layers ? [`${n + 1}a`, `${n + 1}b`] : [];
    children.set(`${n}a`, next);
    children.set(`${n}b`, next);
  }
  return children;
};

const RECORDS = {
  none: () => true,
  path: ({ id, path }) => !path.includes(id),
  all: ({ id, seen }) => !seen.has(id),
};

// record: none(기록 없음), path(지금 지나온 길만), all(본 것 전부)
export const explore = (children, start, { record, limit = Infinity }) => {
  const stack = [{ id: start, path: [] }];
  const seen = new Set();
  let visits = 0;
  while (stack.length && visits < limit) {
    const { id, path } = stack.pop();
    if (!RECORDS[record]({ id, path, seen })) continue;
    seen.add(id);
    visits += 1;
    for (const child of children.get(id)) stack.push({ id: child, path: record === 'path' ? [...path, id] : path });
  }
  return { visits, kinds: seen.size, finished: stack.length === 0 };
};

const TAKE = { bfs: (waiting) => waiting.shift(), dfs: (waiting) => waiting.pop() };
export const order = (children, start, how) => {
  const waiting = [start];
  const seen = new Set([start]);
  const visited = [];
  let most = 1;
  while (waiting.length) {
    const id = TAKE[how](waiting);
    visited.push(id);
    const next = children.get(id).filter((c) => !seen.has(c));
    next.forEach((c) => seen.add(c));
    waiting.push(...(how === 'dfs' ? next.reverse() : next));
    most = Math.max(most, waiting.length);
  }
  return { visited, most };
};

// 위상 정렬(Kahn). needs는 [작업, 먼저 끝나야 하는 작업]의 목록이다.
export const sortTasks = (tasks, needs) => {
  const left = new Map(tasks.map((t) => [t, needs.filter(([task]) => task === t).length]));
  const ready = tasks.filter((t) => left.get(t) === 0);
  const done = [];
  while (ready.length) {
    const now = ready.shift();
    done.push(now);
    for (const [task] of needs.filter(([, before]) => before === now)) {
      left.set(task, left.get(task) - 1);
      if (left.get(task) === 0) ready.push(task);
    }
  }
  return { done, stuck: tasks.filter((t) => !done.includes(t)) };
};

export const CATEGORIES = new Map([
  ['의류', null], ['아우터', '의류'], ['패딩', '아우터'], ['롱패딩', '패딩'], ['신발', null], ['부츠', '신발'],
]);
export const moved = (id, parent, from = CATEGORIES) => new Map(from).set(id, parent);
