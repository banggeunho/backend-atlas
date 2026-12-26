import { pause } from './request.mjs';

// 100ms로 나눈 나머지가 매번 달라지게 해, 재계산이 주기의 여러 지점에서 시작하게 한다.
export const RECALCULATE_EVERY_MS = 537;

// 앞 요청이 늦어도 정한 시각에 다음 요청을 보낸다. 기다렸다 보내면 멈춘 동안의 요청이 결과에서 빠진다.
export const sendEvery = async (get, path, everyMs, seconds) => {
  const startedAt = performance.now();
  const requests = [];
  for (let i = 0; i < (seconds * 1_000) / everyMs; i += 1) {
    await pause(Math.max(0, startedAt + i * everyMs - performance.now()));
    const sentAt = performance.now();
    requests.push(get(path).then(() => performance.now() - sentAt));
  }
  return Promise.all(requests);
};
