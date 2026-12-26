// 대상 그룹의 규칙만 모은 순수 함수. 근거는 ALB 문서의 헬스 체크 절이다.
export const newTarget = (address) => ({ ...address, state: 'initial', streak: 0, inflight: new Set() });

const settle = (target, state) => Object.assign(target, { state, streak: 0 });

// 처음 등록한 대상은 한 번만 성공하면 정상, 실패는 처음부터 연속 횟수로 센다.
export const recordCheck = (target, ok, { healthy, unhealthy }) => {
  if (target.state === 'draining') return target;
  if (target.state === 'initial' && ok) return settle(target, 'healthy');
  const agrees = target.state !== 'initial' && ok === (target.state === 'healthy');
  if (agrees) return Object.assign(target, { streak: 0 });
  target.streak += 1;
  if (target.streak < (ok ? healthy : unhealthy)) return target;
  return settle(target, ok ? 'healthy' : 'unhealthy');
};

// 정상 대상만 고른다. 모두 비정상이면 전부에 보낸다(fail open).
// 등록 취소 중이거나 첫 확인 전인 대상만 있을 때 고르지 않는 것은 문서에 없어 실험에서 정했다.
export const candidates = (targets) => {
  const registered = targets.filter((t) => t.state !== 'draining');
  const healthy = registered.filter((t) => t.state === 'healthy');
  if (healthy.length) return healthy;
  return registered.filter((t) => t.state === 'unhealthy');
};

// 보낼 대상을 고르지 못한 이유.
export const emptyReason = (targets) => {
  if (!targets.length) return '등록된 대상 없음';
  if (targets.every((t) => t.state === 'draining')) return '등록 취소 중만 있음';
  return '첫 확인 전';
};
