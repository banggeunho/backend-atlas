// 본문에 싣는 코드. 서버마다 처음 걸린 이름을 하나씩 남기고, 못 찾은 서버를 함께 알린다.
const TRIES = 1000;

export const copiesOf = (key, pick, servers) => {
  const found = new Map();
  for (let i = 0; i < TRIES; i += 1) {
    const name = `${key}:copy${i}`;
    const server = pick(name);
    if (!found.has(server)) {
      found.set(server, name);
    }
  }
  const missing =
    servers.filter((s) => !found.has(s));
  return { found, missing };
};
