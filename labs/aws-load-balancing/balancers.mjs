// 서버 목록에서 다음 요청을 보낼 서버의 번호를 고른다. inflight는 응답을 기다리는 요청 수다.
export const roundRobin = () => {
  let turn = -1;
  return (servers) => {
    turn += 1;
    return turn % servers.length;
  };
};

// 같은 수가 여럿이면 차례로 고른다. ALB 문서에는 이때의 순서가 없어 실험에서 정했다.
export const leastOutstanding = () => {
  const next = roundRobin();
  return (servers) => {
    const least = Math.min(...servers.map((s) => s.inflight));
    const ties = servers.flatMap((s, i) => (s.inflight === least ? [i] : []));
    return ties[next(ties)];
  };
};

export const random = (next) => () => (servers) => Math.floor(next() * servers.length);

// 처음 온 사용자만 pick으로 고르고, 그 뒤에는 같은 서버로 보낸다.
export const sticky = (pick) => {
  const chosen = new Map();
  return (servers, user) => {
    if (!chosen.has(user)) chosen.set(user, pick(servers));
    return chosen.get(user);
  };
};
