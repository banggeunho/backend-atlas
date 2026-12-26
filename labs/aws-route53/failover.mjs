// Route 53 장애 조치 라우팅의 판정 규칙만 옮긴 순수 함수

// 연속으로 threshold번 다른 결과가 나와야 상태를 바꾼다. 처음에는 정상이다.
export const createStatus = (threshold) => {
  let healthy = true;
  let streak = 0;
  return (passed) => {
    streak = passed === healthy ? 0 : streak + 1;
    if (streak < threshold) return healthy;
    healthy = passed;
    streak = 0;
    return healthy;
  };
};

// 보조만 정상일 때 보조를 답한다. 둘 다 비정상이면 프라이머리를 답한다.
export const choose = (primaryHealthy, secondaryHealthy) =>
  !primaryHealthy && secondaryHealthy ? 'secondary' : 'primary';

// 간격은 응답을 받은 때부터 잰다.
export const runCheck = async ({ probe, sleep, intervalMs, report, alive }) => {
  while (alive()) {
    report(await probe());
    await sleep(intervalMs);
  }
};
