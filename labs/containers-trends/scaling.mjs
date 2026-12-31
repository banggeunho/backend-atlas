// AWS가 발표에 적은 시험 결과(초). 20초 지표와 지표 발행 개선을 함께 적용한 값이고, 우리가 잰 값이 아니다.
// total은 새 태스크를 준비할 때까지다. 계산에서는 준비가 끝나면 바로 요청을 받는다고 가정한다.
export const AWS_TEST = { before: { trigger: 363, total: 386 }, after: { trigger: 86, total: 109 } };

const EXCESS_PER_SECOND = 300 - 2 * 100;

export const unserved = (trigger, taskStart) => {
  const seconds = trigger + taskStart;
  return { seconds, requests: seconds * EXCESS_PER_SECOND };
};

export const compare = (taskStart) => {
  const before = unserved(AWS_TEST.before.trigger, taskStart);
  const after = unserved(AWS_TEST.after.trigger, taskStart);
  return { before, after, savedPercent: Math.round((1 - after.requests / before.requests) * 100) };
};
