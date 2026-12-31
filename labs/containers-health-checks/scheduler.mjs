// ECS 문서(ecs_services, deployment-type-ecs)의 교체 규칙만 옮긴 순수 함수들.
export const limits = (desired, minPercent, maxPercent) => ({
  lower: Math.ceil((desired * minPercent) / 100),
  upper: Math.floor((desired * maxPercent) / 100),
});

// 비정상 태스크 교체. counts는 멈추는 중이 아닌 태스크 수, stopping은 한도에 함께 셀 멈추는 중인 태스크 수.
// graced는 유예 중인 비정상 태스크. 교체할 까닭은 되지 않지만, 원하는 개수를 넘으면 멈출 수 있다.
export const planReplace = ({ desired, upper, healthy, waiting, unhealthy, graced = 0, stopping = 0, trimEarly = false }) => {
  const total = healthy + waiting + unhealthy + graced;
  const failing = unhealthy + graced;
  const none = { start: 0, stopUnhealthy: 0, stopHealthy: 0 };
  if (total > desired && failing > 0 && waiting === 0)
    return { ...none, stopUnhealthy: Math.min(failing, total - desired) };
  // 문서는 정상인 태스크만 남은 뒤에 넘치는 것을 멈춘다고 적는다. trimEarly는 뜨는 중인 것이 있어도 먼저 멈추는 조건.
  if (healthy > desired && (trimEarly || total === healthy)) return { ...none, stopHealthy: healthy - desired };
  const missing = Math.max(0, desired - healthy - waiting - graced);
  const room = Math.max(0, upper - total - stopping);
  if (missing > 0 && room > 0) return { ...none, start: Math.min(missing, room) };
  // 자리가 없으면 비정상 태스크를 하나씩 멈춰 자리를 만든다.
  if (missing > 0 && unhealthy > 0 && stopping === 0 && total >= upper) return { ...none, stopUnhealthy: 1 };
  return none;
};
