// 본문의 예시 기록을 만든 식이다. 요청이 고르게 온다고 보고 평균 건수를 센다.
export const cutPerTask = ({ requestSeconds, delaySeconds, perMinute }) =>
  (Math.max(requestSeconds - delaySeconds, 0) * perMinute) / 60;

export const EVENTS = [
  { at: '14:03', what: '새 버전 배포', version: 'old', leaving: 8 },
  { at: '14:20', what: '자동 확장이 줄임', version: 'new', leaving: 2 },
  { at: '14:36', what: '자동 확장이 줄임', version: 'new', leaving: 2 },
  { at: '14:47', what: '이전 버전으로 되돌림', version: 'new', leaving: 4 },
];

export const cutAt = (event, traffic) => event.leaving * cutPerTask(traffic);
