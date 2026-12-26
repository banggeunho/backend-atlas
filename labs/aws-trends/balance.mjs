// 이미지 합성 서버는 한 번에 하나만 처리하고, 겹친 요청은 서버 안에서 앞 요청이 끝날 때까지 기다린다.
const pending = (server, now) => server.ends.filter((end) => end > now).length;

const inTurn = () => {
  let turn = -1;
  return (candidates) => candidates[(turn += 1) % candidates.length];
};

export const roundRobin = () => {
  const next = inTurn();
  return (servers) => next(servers);
};

export const leastOutstanding = () => {
  const next = inTurn();
  return (servers, now) => {
    const counts = servers.map((server) => pending(server, now));
    const least = Math.min(...counts);
    return next(servers.filter((_, i) => counts[i] === least));
  };
};

// 받을 준비가 된 서버가 없으면 고르지 않는다. ALB는 이때 503으로 거절한다.
export const limited = (max) => () => {
  const next = inTurn();
  return (servers, now) => {
    const ready = servers.filter((server) => pending(server, now) < max);
    return ready.length ? next(ready) : undefined;
  };
};

const accept = (server, { at, work }) => {
  const overlap = pending(server, at) + 1;
  const start = Math.max(at, server.ends.at(-1) ?? 0);
  server.ends = [...server.ends.filter((end) => end > at), start + work];
  return { overlap, waited: start - at };
};

export const simulate = (requests, count, pick) => {
  const servers = Array.from({ length: count }, () => ({ ends: [] }));
  return requests.map((request) => {
    const server = pick(servers, request.at);
    return server ? accept(server, request) : { rejected: true };
  });
};
