// 값이 빠지면 NaN과 비교하게 되어 모든 작업이 줄에서 끝나지 않는다. 그래서 시작할 때 멈춘다.
export const readLimit = (value) => {
  const max = Number(value);
  if (!Number.isInteger(max) || max < 1) throw new Error('HASH_LIMIT는 1 이상의 정수여야 함');
  return max;
};

// 동시에 실행하는 수를 정하고, 나머지는 우리 코드의 줄에서 기다리게 한다. 줄이 너무 길면 바로 거절한다.
export function createLimit(max, maxWaiting = Infinity) {
  const waiting = [];
  let running = 0;

  const enter = () => {
    if (running < max) {
      running += 1;
      return undefined;
    }
    if (waiting.length >= maxWaiting) throw new Error('해시 줄이 가득 참');
    return new Promise((go) => waiting.push(go));
  };
  const leave = () => {
    const next = waiting.shift();
    if (next) return next();
    running -= 1;
  };
  const run = async (job) => {
    await enter();
    try {
      return await job();
    } finally {
      leave();
    }
  };
  return { run, waiting: () => waiting.length };
}
