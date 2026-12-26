// CPU 한도는 주기마다 쓸 수 있는 CPU 시간으로 걸린다. 다 쓰면 다음 주기가 시작될 때까지 모든 스레드가 멈춘다.
const EPSILON = 1e-9;

// 이벤트 루프 하나를 차례로 쓴다. 다른 스레드의 CPU는 루프가 계산하는 동안 나란히 쓴다고 둔다.
export const createQuotaLoop = ({ cpuMs, containerCpuMs, cpuLimit, periodMs = 100 }) => {
  const burn = containerCpuMs / cpuMs;
  const quota = cpuLimit * periodMs;
  const throttled = new Set();
  let period = 0;
  let used = 0;
  let now = 0;

  const enter = (next) => {
    if (next <= period) return;
    period = next;
    used = 0;
  };
  const waitForNextPeriod = () => {
    throttled.add(period);
    enter(period + 1);
    now = period * periodMs;
  };
  const run = (work) => {
    const left = (period + 1) * periodMs - now;
    const step = Math.min(work, left, (quota - used) / burn);
    now += step;
    used += step * burn;
    if (left - step < EPSILON) enter(period + 1);
    return work - step;
  };

  const compute = (atSeconds) => {
    now = Math.max(now, atSeconds * 1_000);
    enter(Math.floor(now / periodMs));
    let work = cpuMs;
    while (work > EPSILON) {
      if (quota - used < EPSILON) waitForNextPeriod();
      work = run(work);
    }
    return now / 1_000;
  };
  return { compute, throttledPeriods: () => throttled.size };
};
