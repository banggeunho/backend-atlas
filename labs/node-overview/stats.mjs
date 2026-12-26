export const percentile = (values, percent) => {
  if (values.length === 0) throw new Error('잰 값이 없음');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(Math.ceil((percent / 100) * sorted.length) - 1, 0)];
};

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 앞 요청의 답을 기다리지 않고 일정한 간격으로 보낸다. 답을 기다렸다 보내면 막힌 시간이 표본에서 빠진다.
export const sendEvery = async ({ intervalMs, durationMs, send, now = () => performance.now(), wait = pause }) => {
  const startedAt = now();
  const sent = [];
  while (now() - startedAt < durationMs) {
    sent.push(send());
    await wait(intervalMs);
  }
  return Promise.all(sent);
};

export const keepRunning = (work) => {
  let running = true;
  const loop = async () => {
    while (running) await work();
  };
  const done = loop();
  return () => {
    running = false;
    return done;
  };
};
