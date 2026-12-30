// 온 차례로 처리하는 대기열의 모형. 실제 시간을 기다리지 않고 시각만 계산한다.
const push = (heap, item) => {
  let i = heap.push(item) - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heap[parent].at <= heap[i].at) return;
    [heap[parent], heap[i]] = [heap[i], heap[parent]];
    i = parent;
  }
};
const pop = (heap) => {
  const top = heap[0];
  const last = heap.pop();
  if (!heap.length) return top;
  heap[0] = last;
  for (let i = 0; ;) {
    const [left, right] = [2 * i + 1, 2 * i + 2];
    let small = i;
    if (left < heap.length && heap[left].at < heap[small].at) small = left;
    if (right < heap.length && heap[right].at < heap[small].at) small = right;
    if (small === i) return top;
    [heap[small], heap[i]] = [heap[i], heap[small]];
    i = small;
  }
};

// jobs: 온 시각 순서의 [{ arrive, work }]. 처리기 count개가 온 차례로 가져간다.
export const serve = (jobs, count) => {
  const free = [];
  for (let i = 0; i < count; i += 1) push(free, { at: 0 });
  return jobs.map(({ arrive, work }) => {
    const start = Math.max(arrive, pop(free).at);
    push(free, { at: start + work });
    return { arrive, start, end: start + work, wait: start - arrive, total: start + work - arrive };
  });
};

// 여러 자리를 차례로 지나는 요청. stages: [{ count, work: () => 초 }]
// source: 열린 방식이면 { times }, 닫힌 방식이면 { users, think: () => 초, until }
export const run = (stages, source) => {
  const events = [];
  const places = stages.map(({ count, work }) => ({ free: count, work, line: [], busy: 0 }));
  const done = [];
  const enter = (request, stage, at) => {
    const place = places[stage];
    if (!place.free) return void place.line.push(request);
    begin(request, stage, at);
  };
  const begin = (request, stage, at) => {
    const place = places[stage];
    const work = place.work(at);
    place.free -= 1;
    place.busy += work;
    push(events, { at: at + work, request, stage });
  };
  const arrive = (at) => push(events, { at, request: { arrive: at }, stage: -1 });
  const next = (at) => { if (source.users && at < source.until) arrive(at + source.think()); };
  if (source.times) source.times.forEach(arrive);
  for (let i = 0; i < (source.users ?? 0); i += 1) arrive(source.think());
  while (events.length) {
    const { at, request, stage } = pop(events);
    if (stage >= 0) {
      const place = places[stage];
      place.free += 1;
      if (place.line.length) begin(place.line.shift(), stage, at);
    }
    if (stage + 1 < places.length) { enter(request, stage + 1, at); continue; }
    done.push({ arrive: request.arrive, end: at, total: at - request.arrive });
    next(at);
  }
  return { done, busy: places.map((place) => place.busy) };
};
