const HIDDEN_MS = 30_000;

// 메모리에만 두는 흉내 낸 큐다. 꺼낸 일은 숨겼다가, 정한 시간 안에 끝났다는 말이 없으면 다시 내준다.
export const createStore = (now = Date.now, hiddenMs = HIDDEN_MS) => {
  const jobs = new Map();
  let last = 0;
  let finished = 0;
  const add = (path) => {
    last += 1;
    jobs.set(last, { key: last, path, visibleAt: 0 });
  };
  const take = () => {
    const job = jobs.values().find(({ visibleAt }) => visibleAt <= now());
    if (!job) return undefined;
    job.visibleAt = now() + hiddenMs;
    return { key: job.key, path: job.path };
  };
  const done = (key) => {
    if (jobs.delete(key)) finished += 1;
  };
  return { add, take, done, counts: () => ({ left: jobs.size, finished }) };
};
