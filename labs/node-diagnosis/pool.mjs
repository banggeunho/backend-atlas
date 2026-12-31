// 연결을 max개까지만 빌려주는 풀이다. 모자라면 온 순서대로 기다리게 한다.
export const createPool = ({ max, connect }) => {
  const idle = Array.from({ length: max }, connect);
  const waiting = [];
  const acquire = () => {
    const connection = idle.pop();
    if (connection) return Promise.resolve(connection);
    return new Promise((resolve) => waiting.push(resolve));
  };
  const release = (connection) => {
    const next = waiting.shift();
    if (next) return next(connection);
    idle.push(connection);
  };
  const use = async (job) => {
    const connection = await acquire();
    try {
      return await job(connection);
    } finally {
      release(connection);
    }
  };
  return { acquire, release, use, waitingCount: () => waiting.length, usedCount: () => max - idle.length };
};
