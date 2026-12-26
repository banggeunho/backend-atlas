import http from 'node:http';

// 요청에 쓸 http.Agent를 고르는 방법. Agent는 연결을 보관했다가 다시 쓰는 객체다.
export const AGENTS = {
  perRequest: () => () => new http.Agent({ keepAlive: true }),
  closing: () => {
    const agent = new http.Agent({ keepAlive: false });
    return () => agent;
  },
  shared: ({ maxSockets = Infinity } = {}) => {
    const agent = new http.Agent({ keepAlive: true, maxSockets });
    return () => agent;
  },
};

export const createStats = () => ({ open: 0, maxOpen: 0, active: 0, maxActive: 0, results: [] });

const add = (stats, key, max, amount) => {
  stats[key] += amount;
  stats[max] = Math.max(stats[max], stats[key]);
};

const trackConnection = (socket, stats) => {
  socket.once('connect', () => {
    add(stats, 'open', 'maxOpen', 1);
    socket.once('close', () => add(stats, 'open', 'maxOpen', -1));
  });
};

// active는 호출한 쪽이 아직 성공이나 실패를 받지 못한 요청이다. 포기한 뒤 Agent 안에 남은 요청은 세지 않는다.
// 요청 하나를 보내고 결과를 stats에 남긴다. 연결을 기다리는 시간과 연결을 맺는 시간에 따로 한도를 둔다.
export const call = ({ host, port, agent, connectMs, waitMs = 0 }, stats) =>
  new Promise((resolve) => {
    const startedAt = performance.now();
    let timer;
    let finished = false;
    add(stats, 'active', 'maxActive', 1);
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      add(stats, 'active', 'maxActive', -1);
      stats.results.push({ result, host, ms: performance.now() - startedAt });
      resolve();
    };
    const request = http.get({ host, port, agent }, (response) => {
      response.resume().once('end', () => finish('ok'));
    });
    // 연결을 배정받지 못한 요청은 destroy해도 배정될 때까지 오류를 알리지 않으므로 여기서 바로 끝낸다.
    const giveUp = (reason, ms) => {
      timer = setTimeout(() => {
        finish(reason);
        request.destroy();
      }, ms);
    };
    request.on('error', () => finish('error'));
    if (waitMs) giveUp('waited', waitMs);
    request.once('socket', (socket) => {
      clearTimeout(timer);
      if (!socket.connecting) return;
      trackConnection(socket, stats);
      giveUp('connect', connectMs);
      socket.once('connect', () => clearTimeout(timer));
    });
  });

const percent = (part, whole) => Math.round((100 * part) / whole);

const failedPercent = (results) => percent(results.filter((r) => r.result === 'connect').length, results.length);

export const summarize = ({ maxOpen, maxActive, results }) => {
  const count = (result) => results.filter((r) => r.result === result).length;
  return {
    total: results.length,
    maxOpen,
    maxActive,
    failedPercent: Object.fromEntries(Object.entries(Object.groupBy(results, (r) => r.host)).map(([host, own]) => [host, failedPercent(own)])),
    waited: count('waited'),
    error: count('error'),
    slowestMs: Math.max(0, ...results.filter((r) => r.result === 'ok').map((r) => r.ms)),
  };
};
