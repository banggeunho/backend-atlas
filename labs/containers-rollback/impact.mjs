// 이 장에서 가정한 값. AWS에서 잰 값이 아니다. 시간의 단위는 분이다.
export const SHOP = { ordersPerMinute: 600, failurePercent: 5, twoCouponPercent: 15, tasks: 4 };
export const TIMES = { taskStart: 2, detect: 3, weightShift: 1, drain: 1, bake: 10, canaryBake: 10, humanNotices: 30 };

const ROLLING_RETURN = TIMES.taskStart;
export const METHODS = {
  manual: { share: 100, minutes: TIMES.humanNotices + ROLLING_RETURN },
  rolling: { share: 100, minutes: TIMES.detect + ROLLING_RETURN },
  blueGreen: { share: 100, minutes: TIMES.detect + TIMES.weightShift },
  canary: { share: 10, minutes: TIMES.detect + TIMES.weightShift },
};

// 배포를 시작한 때를 0분으로 둔 시각. bake time이 없으면 경보가 완료보다 늦다.
export const alarmTimeline = (times = TIMES) => {
  const alarm = times.taskStart + times.detect;
  const finished = times.taskStart + times.drain;
  return { alarm, finished, late: alarm - finished };
};

export const impactOf = ({ share, minutes }, shop = SHOP) => {
  const orders = (shop.ordersPerMinute * share * minutes) / 100;
  return {
    minutes,
    orders,
    failed: (orders * shop.failurePercent) / 100,
    twoCoupons: (orders * shop.twoCouponPercent) / 100,
  };
};

// 문제없이 끝난 배포에서 평소보다 더 떠 있는 태스크 수 × 시간.
const EXTRA_MINUTES = {
  rolling: TIMES.taskStart + TIMES.drain,
  blueGreen: TIMES.taskStart + TIMES.bake + TIMES.drain,
  canary: TIMES.taskStart + TIMES.canaryBake + TIMES.bake + TIMES.drain,
};
export const extraTaskMinutes = (method, tasks = SHOP.tasks) => EXTRA_MINUTES[method] * tasks;

// 새 버전이 전체 주문의 share%를 받을 때 1분 동안의 지표.
export const metricsPerMinute = (share, shop = SHOP) => {
  const newOrders = (shop.ordersPerMinute * share) / 100;
  const failed = (newOrders * shop.failurePercent) / 100;
  return { newOrders, failed, serviceRate: (failed / shop.ordersPerMinute) * 100, newGroupRate: (failed / newOrders) * 100 };
};

// 건수로 울리는 경보는 카나리 단계를 놓치고, 모두 옮긴 뒤에야 울린다.
export const missedCanary = () => {
  const during = impactOf({ share: METHODS.canary.share, minutes: TIMES.canaryBake }).failed;
  const after = impactOf(METHODS.blueGreen).failed;
  return { during, after, total: during + after };
};
