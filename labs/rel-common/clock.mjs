// 가상 시계. 기다리지 않고 시각만 앞으로 넘긴다. 같은 시각의 일은 넣은 차례로 한다.
export const makeClock = () => {
  const heap = [];
  let [time, order] = [0, 0];
  const before = (a, b) => a.at < b.at || (a.at === b.at && a.order < b.order);
  const swap = (i, j) => { [heap[i], heap[j]] = [heap[j], heap[i]]; };
  const up = (i) => {
    const parent = (i - 1) >> 1;
    if (i === 0 || !before(heap[i], heap[parent])) return;
    swap(i, parent);
    up(parent);
  };
  const down = (i) => {
    const small = [2 * i + 1, 2 * i + 2].filter((child) => child < heap.length).reduce((best, child) => (before(heap[child], heap[best]) ? child : best), i);
    if (small === i) return;
    swap(i, small);
    down(small);
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) { heap[0] = last; down(0); }
    return top;
  };
  const at = (when, work) => { up(heap.push({ at: when, order: order += 1, work }) - 1); };
  const run = (until = Infinity) => {
    while (heap.length && heap[0].at <= until) {
      const next = pop();
      time = next.at;
      next.work();
    }
  };
  const nextAt = () => heap[0]?.at ?? Infinity;
  return { now: () => time, at, after: (wait, work) => at(time + wait, work), run, nextAt };
};
