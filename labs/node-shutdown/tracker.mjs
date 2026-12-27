// 진행 중인 일을 이름과 함께 세고, 모두 끝날 때까지 기다린다.
export const createTracker = () => {
  const running = new Map();

  const track = (name, job) => {
    const done = Promise.try(job).finally(() => running.delete(done));
    running.set(done, name);
    return done;
  };
  const idle = async () => {
    while (running.size > 0) await Promise.allSettled(running.keys());
  };
  return { track, idle, left: () => [...running.values()] };
};
