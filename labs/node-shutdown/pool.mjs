// node-postgres의 풀을 흉내 낸다: 연결 max개, end() 뒤의 조회는 거절, 빌려 간 연결은 돌아온 뒤에 닫는다.
// end() 때 줄에서 기다리던 조회에는 연결을 주지 않는다. pg-pool처럼 답 없이 남는다.
export const createPool = ({ max, send }) => {
  const line = [];
  let used = 0;
  let ending;

  const settle = () => {
    if (ending && used === 0) ending.resolve();
  };
  const release = () => {
    used -= 1;
    if (ending) return settle();
    const next = line.shift();
    if (next) lend(next);
  };
  const lend = (resolve) => {
    used += 1;
    let returned = false;
    resolve({
      query: send,
      release: () => {
        if (returned) return;
        returned = true;
        release();
      },
    });
  };
  const connect = async () => {
    if (ending) throw new Error('Cannot use a pool after calling end on the pool');
    return new Promise((resolve) => (used < max ? lend(resolve) : line.push(resolve)));
  };
  const query = async (text) => {
    const client = await connect();
    try {
      return await client.query(text);
    } finally {
      client.release();
    }
  };
  const end = () => {
    ending ??= Promise.withResolvers();
    settle();
    return ending.promise;
  };
  return { connect, query, end, used: () => used, waiting: () => line.length };
};
