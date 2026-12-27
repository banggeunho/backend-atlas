// 겹친 배포를 분 단위로 계산한다. AWS와 GitHub를 잰 값이 아니라 정한 시간을 더한 것이다.
// 한 줄로 세우는 범위: none(세우지 않음), deploy(배포 작업만), workflow(빌드까지)
const queue = (jobs) => {
  let free = 0;
  return [...jobs].sort((a, b) => a.ready - b.ready).map((job) => {
    const start = Math.max(job.ready, free);
    free = start + job.minutes;
    return { ...job, start, end: free };
  });
};

const plans = {
  none: ({ pushed, build }) => ({ ready: pushed + build, minutes: 0, lead: 0 }),
  deploy: ({ pushed, build, roll }) => ({ ready: pushed + build, minutes: roll, lead: 0 }),
  workflow: ({ pushed, build, roll }) => ({ ready: pushed, minutes: build + roll, lead: build }),
};

export const timeline = ({ runs, roll, scope }) => {
  const jobs = queue(runs.map((run) => ({ commit: run.commit, ...plans[scope]({ ...run, roll }) })));
  const updates = jobs.map(({ commit, start, lead }) => ({ commit, update: start + lead })).sort((a, b) => a.update - b.update);
  const last = updates.at(-1);
  return { updates, final: last.commit, done: last.update + roll };
};

// 기본값(single): 하나는 실행하고 하나만 기다린다. 새 실행이 오면 기다리던 것을 취소한다.
export const waitSingle = ({ runs, minutes }) => {
  let running = null;
  let pending = null;
  const canceled = [];
  const started = [];
  const start = (run, at) => { running = { ...run, until: at + minutes }; started.push({ commit: run.commit, at }); };
  const settle = (now) => {
    if (!running || running.until > now) return;
    const { until } = running;
    running = null;
    if (!pending) return;
    start(pending, until);
    pending = null;
    settle(now);
  };
  const arrive = (run) => {
    settle(run.pushed);
    if (!running) return start(run, run.pushed);
    if (pending) canceled.push(pending.commit);
    pending = run;
  };
  runs.forEach(arrive);
  settle(Infinity);
  return { started, canceled };
};
