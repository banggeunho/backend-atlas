import { limits } from '../containers-health-checks/scheduler.mjs';

export { limits };

// 한 번에 몇 개를 띄우고 멈출 수 있는지. 문서의 올림·내림을 그대로 쓴다.
export const planDeploy = ({ desired, lower, upper, old, fresh, healthy, stopping = 0 }) => ({
  start: Math.max(0, Math.min(desired - fresh, upper - old - fresh - stopping)),
  stopOld: Math.max(0, Math.min(old, healthy - lower)),
});

// 첫 걸음에 움직일 수 있는 태스크 수와 막히는지 여부.
export const firstStep = (desired, min, max) => {
  const { lower, upper } = limits(desired, min, max);
  return { lower, upper, start: Math.max(0, Math.min(desired, upper - desired)), stop: Math.max(0, desired - lower),
    stuck: upper - desired <= 0 && desired - lower <= 0 };
};

export const connections = ({ tasks, pool }) => tasks * pool;

// 함께 연결을 쥘 수 있는 태스크 수의 상한. 등록 취소 중인 태스크가 최대 비율에 들지 않는다고 보고 많은 쪽으로 센다.
// 도중에 죽어 다시 뜨는 태스크가 없다면 옛것과 새것을 모두 더한 수를 넘지 않는다.
export const holding = ({ desired, maxPercent, drain, fastestLaunch }) => {
  const { upper } = limits(desired, 100, maxPercent);
  const overlap = Math.floor(drain / fastestLaunch) * (upper - desired);
  return Math.min(2 * desired, upper + overlap);
};
