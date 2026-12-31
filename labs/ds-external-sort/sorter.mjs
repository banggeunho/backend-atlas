// 메모리에 정해진 개수만 올리며 정렬한다. 묶음의 수, 단계, 읽고 쓴 양을 센다.
export const makeRuns = (items, memory, compare) => {
  const runs = [];
  for (let at = 0; at < items.length; at += memory) runs.push(items.slice(at, at + memory).sort(compare));
  return runs;
};

const sink = (heap, less) => {
  let at = 0;
  while (at * 2 + 1 < heap.length) {
    let low = at * 2 + 1;
    if (low + 1 < heap.length && less(heap[low + 1], heap[low])) low += 1;
    if (less(heap[at], heap[low])) return;
    [heap[at], heap[low]] = [heap[low], heap[at]];
    at = low;
  }
};

// 단계마다 힙에 든 값(묶음 순서), 내보낸 값, 새로 읽은 값을 남긴다.
export const mergeSteps = (runs, compare) => {
  const less = (a, b) => (compare(a.value, b.value) || a.run - b.run) < 0;
  const next = runs.map(() => 1);
  const heap = runs.map((run, i) => ({ value: run[0], run: i })).sort((a, b) => (less(a, b) ? -1 : 1));
  const steps = [];
  while (heap.length) {
    const held = [...heap].sort((a, b) => a.run - b.run).map((x) => x.value);
    const { value: out, run } = heap[0];
    const read = runs[run][next[run]++];
    if (read === undefined) heap[0] = heap.at(-1), heap.pop();
    else heap[0] = { value: read, run };
    sink(heap, less);
    steps.push({ held, out, run, read });
  }
  return steps;
};

export const merge = (runs, compare) => mergeSteps(runs, compare).map((s) => s.out);

const groups = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export const externalSort = (items, { memory, ways, compare }) => {
  let runs = makeRuns(items, memory, compare);
  let passes = 0;
  while (runs.length > 1) {
    runs = groups(runs, ways).map((group) => merge(group, compare));
    passes += 1;
  }
  return { sorted: runs[0] ?? [], passes };
};

// 크기만으로 셈한다. 단계마다 전체를 한 번 읽고 한 번 쓴다고 놓는다.
export const plan = ({ size, memory, ways }) => {
  const counts = [Math.ceil(size / memory)];
  while (counts.at(-1) > 1) counts.push(Math.ceil(counts.at(-1) / ways));
  const passes = counts.length - 1;
  return { counts, passes, moved: passes ? 2 * size * (1 + passes) : 2 * size };
};
