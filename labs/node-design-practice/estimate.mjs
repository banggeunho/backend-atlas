// 본문의 어림 계산을 그대로 옮긴 식이다. 본문의 숫자가 바뀌면 lab.test.mjs가 실패한다.
export const cpusNeeded = (perSecond, cpuMs) => (perSecond * cpuMs) / 1_000;

export const pixelsMiB = (width, height) => (width * height * 4) / 1024 / 1024;

// 1초에 rate장이 seconds 동안 오고 converters개가 cpuMs씩 써서 처리할 때, 마지막에 온 사진이 기다리는 초
export const lastWaitSeconds = ({ rate, seconds, converters, cpuMs }) => {
  const done = converters * (1_000 / cpuMs);
  const left = Math.max(rate - done, 0) * seconds;
  return left / done;
};

// 변환이 blockMs 동안 막고 everyMs마다 되풀이될 때 주문이 더 기다리는 시간의 백분위.
// 주문은 도착했을 때와 dbMs 뒤 답을 받았을 때 두 번 메인 스레드를 쓴다. 줄 선 주문끼리의 기다림은 뺀다.
export const blockedWaitMs = ({ blockMs, everyMs, dbMs, percent }) => {
  const waits = Array.from({ length: everyMs }, (_, arrivedAt) => {
    const toBlock = everyMs - arrivedAt;
    const hitsFirst = arrivedAt < blockMs;
    const hitsSecond = toBlock <= dbMs;
    if (hitsFirst) return blockMs - arrivedAt;
    return hitsSecond ? blockMs - (dbMs - toBlock) : 0;
  });
  waits.sort((a, b) => a - b);
  return waits[Math.ceil((percent / 100) * waits.length) - 1];
};
