// 본문에 쓴 값
export const ARRIVALS = [60, 100, 180, 300];
export const LIMITS = { quotaVcpu: 6, otherVcpu: 2, freeIps: 20, dbConnections: 100, otherConnections: 40 };
export const RAISED = { ...LIMITS, quotaVcpu: 20 };
// 태스크 하나가 1분에 끝낼 수 있는 3,000건보다 낮게 잡은 목표값
export const TARGET_PER_MINUTE = 2_000;
