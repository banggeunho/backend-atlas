export class Overloaded extends Error {}

export const createGate = (options) => {
  const { limit, maxQueue, needMs } = options;
  const queue = [];
  let running = 0;

  const start = async (job) => {
    running += 1;
    try {
      job.ok(await job.work());
    } catch (error) {
      job.fail(error);
    } finally {
      running -= 1;
      next();
    }
  };
  const take = (job) => {
    const left = job.deadline - Date.now();
    if (left >= needMs) return start(job);
    return job.fail(new Overloaded());
  };
  const next = () => {
    while (running < limit && queue.length)
      take(queue.shift());
  };

  const gate = (deadline, work) =>
    new Promise((ok, fail) => {
      if (queue.length >= maxQueue)
        return fail(new Overloaded());
      queue.push({ deadline, work, ok, fail });
      next();
    });
  gate.load = () => ({ running, waiting: queue.length });
  return gate;
};
