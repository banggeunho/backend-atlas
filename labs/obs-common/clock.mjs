// 진짜로 기다리지 않는 시계. 기다리는 일을 시각의 순서대로 하나씩 깨운다. 실험을 되풀이해도 결과가 같다.
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

export const makeClock = () => {
  const waiting = [];
  let now = 0;
  return {
    now: () => now,
    wait: (ms) => new Promise((resolve) => { waiting.push({ at: now + ms, resolve }); }),
    run: async () => {
      await settle();
      while (waiting.length) {
        waiting.sort((a, b) => a.at - b.at);
        const next = waiting.shift();
        now = next.at;
        next.resolve();
        await settle();
      }
    },
  };
};
