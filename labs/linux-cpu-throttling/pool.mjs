// 정한 수의 워커에 일을 차례로 나눠 준다. 워커가 죽으면 기다리던 일이 끝나지 않으므로 바로 알린다.
export const createPool = (size, createWorker) => {
  const idle = [];
  const waiting = [];
  const assign = () => {
    while (idle.length > 0 && waiting.length > 0) {
      const worker = idle.pop();
      const { job, resolve } = waiting.shift();
      worker.once('message', () => {
        resolve();
        idle.push(worker);
        assign();
      });
      worker.postMessage(job);
    }
  };
  for (let i = 0; i < size; i += 1) {
    const worker = createWorker();
    worker.on('error', (error) => {
      throw error;
    });
    idle.push(worker);
  }
  return (job) =>
    new Promise((resolve) => {
      waiting.push({ job, resolve });
      assign();
    });
};
