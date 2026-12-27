// 같은 모형을 가상 시간과 실제 시간(배속)으로 돌리기 위한 시계.
export const virtualClock = () => {
  let time = 0;
  let order = 0;
  const heap = [];
  const before = (a, b) => a.at - b.at || a.order - b.order;
  const swap = (i, j) => ([heap[i], heap[j]] = [heap[j], heap[i]]);
  const up = (i) => {
    const parent = (i - 1) >> 1;
    if (i === 0 || before(heap[parent], heap[i]) <= 0) return;
    swap(i, parent);
    up(parent);
  };
  const down = (i) => {
    const [l, r] = [2 * i + 1, 2 * i + 2];
    const small = [l, r].filter((c) => c < heap.length).reduce((m, c) => (before(heap[c], heap[m]) < 0 ? c : m), i);
    if (small === i) return;
    swap(i, small);
    down(small);
  };
  const pop = () => {
    swap(0, heap.length - 1);
    const top = heap.pop();
    down(0);
    return top;
  };
  return {
    now: () => time,
    stop: () => { heap.length = 0; },
    after(ms, fn) {
      const event = { at: time + ms, order: order++, fn };
      heap.push(event);
      up(heap.length - 1);
      return () => { event.fn = null; };
    },
    async run(until) {
      while (heap.length && heap[0].at <= until) {
        const event = pop();
        time = event.at;
        event.fn?.();
      }
      time = until;
    },
  };
};

export const realClock = (speed) => {
  const start = performance.now();
  let over = false; // 관찰이 끝난 뒤에 남은 타이머는 아무 일도 하지 않는다
  return {
    now: () => (performance.now() - start) * speed,
    after(ms, fn) {
      const timer = setTimeout(() => over || fn(), Math.max(0, ms / speed));
      return () => clearTimeout(timer);
    },
    stop: () => { over = true; },
    run: (until) => new Promise((done) => setTimeout(done, until / speed - (performance.now() - start))),
  };
};

export const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
