const FAIL_MS = 5;

// 처리 칸(workers) 수만큼 동시에 처리하고, 넘치면 온 순서대로 기다린다.
const finishAt = (server, now, work) => {
  if (server.failing) return now + FAIL_MS;
  const slot = server.free.indexOf(Math.min(...server.free));
  server.free[slot] = Math.max(now, server.free[slot]) + work * server.slowdown;
  return server.free[slot];
};

const settle = (server, now) => {
  server.pending = server.pending.filter((end) => end > now);
  server.inflight = server.pending.length;
};

export const createServer = ({ workers = 5, slowdown = 1, failing = false } = {}) =>
  ({ slowdown, failing, free: Array(workers).fill(0), pending: [], inflight: 0, count: 0 });

// 가상 시간으로 요청을 순서대로 보내고, 요청마다 간 서버, 일의 양, 걸린 시간을 돌려준다.
export const simulate = (requests, servers, pick) =>
  requests.map(({ at, work }) => {
    servers.forEach((s) => settle(s, at));
    const index = pick(servers);
    const server = servers[index];
    const end = finishAt(server, at, work);
    server.pending.push(end);
    server.count += 1;
    return { index, work, took: end - at, failed: server.failing };
  });

export const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1];
};
