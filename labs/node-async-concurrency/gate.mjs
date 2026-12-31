// 동시에 처리하는 수를 정하고 나머지는 온 순서대로 기다리게 한다. 처리 능력이 정해진 상대 서버를 흉내 낸다.
export const createGate = (max) => {
  const waiting = [];
  let running = 0;
  const enter = () => {
    if (running >= max) return new Promise((go) => waiting.push(go));
    running += 1;
    return Promise.resolve();
  };
  const leave = () => {
    const next = waiting.shift();
    if (next) return next();
    running -= 1;
  };
  return { enter, leave };
};
