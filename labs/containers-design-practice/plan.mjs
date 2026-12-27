// 본문의 어림 계산을 그대로 옮긴 식이다. 시간은 모두 분이고, AWS에서 잰 값이 아니라 정한 값이다.
export const BASE = {
  perSecond: 400, perTask: 100, zones: 3, failRate: 0.05, alarmRate: 0.02,
  start: 2, resolve: 0.5, drain: 0.5, alarm: 3, shift: 1, build: 4, bake: 5, canaryBake: 10, canaryShare: 0.1,
};

export const survivors = (tasks, zones) => tasks - Math.ceil(tasks / zones);

// 영역이 하나뿐이면 몇 개를 띄워도 남는 태스크가 없어 답이 없다.
export const tasksFor = ({ perSecond, perTask, zones }) => {
  if (zones < 2) return null;
  const needed = Math.ceil(perSecond / perTask);
  let tasks = needed;
  while (survivors(tasks, zones) < needed) tasks += 1;
  return tasks;
};

export const maxTasks = (tasks, percent) => Math.floor((tasks * percent) / 100);

const failuresPerMinute = (p) => p.perSecond * 60 * p.failRate;

const STEP = 0.5;

// 전부 새 버전이 되어도 기준을 넘지 못하면 경보는 영영 울리지 않는다.
export const alarmFires = (p) => p.failRate > p.alarmRate;

const minuteNoticed = (p, shareAt) => {
  let minute = 0;
  while (shareAt(minute) * p.failRate <= p.alarmRate) minute += STEP;
  return minute;
};

// 다시 띄워 되돌리는 롤링 배포. batch개씩 바꾸는 동안 새 버전의 몫을 30초 단위로 더한다.
export const rollingFailures = (p, { tasks, batch }) => {
  if (!Number.isInteger(batch) || batch < 1) throw new RangeError('batch는 1 이상의 정수여야 한다');
  if (!alarmFires(p)) return null;
  const shareAt = (minute) => Math.min((Math.floor(minute / p.start) + 1) * batch, tasks) / tasks;
  const alarmAt = minuteNoticed(p, shareAt) + p.alarm;
  const before = Array.from({ length: alarmAt / STEP }, (_, i) => shareAt(i * STEP));
  const peak = shareAt(alarmAt - STEP);
  const rounds = Math.ceil((peak * tasks) / batch);
  const after = Array.from({ length: (rounds * p.start) / STEP }, (_, i) => peak - (Math.floor((i * STEP) / p.start) * batch) / tasks);
  const minutes = [...before, ...after].reduce((a, b) => a + b, 0) * STEP;
  return Math.round(minutes * failuresPerMinute(p));
};

export const shiftFailures = (p, share = 1) =>
  (alarmFires(p) ? Math.round((p.alarm + p.shift) * share * failuresPerMinute(p)) : null);

// 되돌아갈 때까지 새 버전이 받는 요청
export const exposedRequests = (p, share = 1) => Math.round(p.perSecond * 60 * (p.alarm + p.shift) * share);

export const manualFailures = (p, minutes) => Math.round(minutes * failuresPerMinute(p));

export const draftMinutes = (p, deregistrationMinutes, stopMinutes) => p.resolve + p.start + deregistrationMinutes + stopMinutes;

export const deployMinutes = (p, { method, tasks = 6, batch = tasks, cleanup = p.drain }) => ({
  rolling: Math.ceil(tasks / batch) * p.start + cleanup + p.bake,
  blueGreen: p.start + p.bake + cleanup,
  canary: p.start + p.canaryBake + p.bake + cleanup,
}[method]);

export const rollingExtra = (p, tasks, drain = p.drain) => tasks * (p.start + drain);

export const shiftExtra = (p, tasks, method) => tasks * deployMinutes(p, { method, tasks });

export const connections = ({ tasks, pool }) => tasks * pool;

export const poolFor = ({ limit, tasks }) => Math.floor(limit / tasks);

export const busyConnections = ({ perSecond, dbSeconds }) => perSecond * dbSeconds;
