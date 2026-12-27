// 최근 본 상품: 방문자 번호마다 상품 정보를 남긴다. 고치기 전과 후를 같은 모양으로 둔다.
export class Visit {
  constructor(item, now) {
    this.item = item;
    this.viewedAt = now;
  }
}

export const createUnlimited = (now = Date.now) => {
  const recentByVisitor = new Map();
  return {
    add: (visitorId, item) => recentByVisitor.set(visitorId, new Visit(item, now())),
    find: (visitorId) => recentByVisitor.get(visitorId)?.item,
    sweep: () => {},
    size: () => recentByVisitor.size,
  };
};

export const createRecent = (max, ttlMs, now = Date.now) => {
  const recentByVisitor = new Map();
  const isOld = (visit) => now() - visit.viewedAt >= ttlMs;

  const add = (visitorId, item) => {
    // 지웠다 넣어 가장 뒤로 보낸다
    recentByVisitor.delete(visitorId);
    recentByVisitor.set(visitorId, new Visit(item, now()));
    if (recentByVisitor.size <= max) return;
    const [oldest] = recentByVisitor.keys();
    recentByVisitor.delete(oldest);
  };
  const find = (visitorId) => {
    const visit = recentByVisitor.get(visitorId);
    return visit && !isOld(visit) ? visit.item : undefined;
  };
  const sweep = () => {
    for (const [visitorId, visit] of recentByVisitor) {
      if (!isOld(visit)) return;
      recentByVisitor.delete(visitorId);
    }
  };
  return { add, find, sweep, size: () => recentByVisitor.size };
};
