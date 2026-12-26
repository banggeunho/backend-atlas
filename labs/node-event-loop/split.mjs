const NEXT = {
  nextTick: (run) => process.nextTick(run),
  queueMicrotask: (run) => queueMicrotask(run),
  setTimeout: (run) => setTimeout(run, 0),
  setImmediate: (run) => setImmediate(run),
};

const runWith = (next) => (chunks, issue) =>
  new Promise((resolve, reject) => {
    const run = (left) => {
      if (left === 0) return resolve();
      try {
        issue();
      } catch (error) {
        return reject(error);
      }
      next(() => run(left - 1));
    };
    run(chunks);
  });

export const SPLITS = {
  ...Object.fromEntries(Object.entries(NEXT).map(([name, next]) => [name, runWith(next)])),
  // 이미 끝난 프로미스를 기다린다. 캐시에서 값을 바로 돌려주는 async 함수가 이렇다.
  await: async (chunks, issue) => {
    for (let i = 0; i < chunks; i += 1) {
      issue();
      await null;
    }
  },
};
