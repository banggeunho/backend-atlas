import { failureThreshold } from '../containers-rollback/breaker.mjs';

// results의 'fail'은 RUNNING이 되지 못했거나 헬스 체크에 실패해 교체된 태스크다.
// 문서의 규칙대로 새 태스크의 결과를 차례로 본다. 완료된 뒤에는 서킷 브레이커가 세지 않는다.
export const deploy = ({ desired, healthyPercent, results }) => {
  const needed = Math.ceil((desired * healthyPercent) / 100);
  const threshold = failureThreshold(desired);
  const step = (state, result) => {
    if (state.status !== 'IN_PROGRESS') return state;
    if (result === 'ok') return { ...state, failures: 0, healthy: state.healthy + 1, status: state.healthy + 1 >= needed ? 'SUCCESSFUL' : state.status };
    return { ...state, failures: state.failures + 1, status: state.failures + 1 >= threshold ? 'ROLLED_BACK' : state.status };
  };
  return results.reduce(step, { status: 'IN_PROGRESS', healthy: 0, failures: 0, needed, threshold });
};

// 새 태스크가 모두 정상이 되는 배포가 끝나는 때(분). ready는 태스크마다 정상이 된 시각이고, 시간은 가정한 값이다.
export const TOGETHER = Array(10).fill(2);
export const finishedAt = ({ ready = TOGETHER, healthyPercent = 100, drain = 10, cleanup }) => {
  const needed = Math.ceil((ready.length * healthyPercent) / 100);
  const healthyAt = ready.toSorted((a, b) => a - b)[needed - 1];
  return cleanup === 'DEFERRED' ? healthyAt : healthyAt + drain;
};

// 정리를 미룬 배포의 결과. 성공하지 못한 배포에는 끝나는 때가 없다.
export const deferredOutcome = (healthyPercent, results) => {
  const { status } = deploy({ desired: results.length, healthyPercent, results });
  return { status, minutes: status === 'SUCCESSFUL' ? finishedAt({ healthyPercent, cleanup: 'DEFERRED' }) : null };
};
