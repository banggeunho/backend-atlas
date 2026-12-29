// 조회 수를 세고 정한 곳에서 멈추는 작은 DB 대역. 값은 한 프로세스 안에 있다.
const POINTS = ['beforeRead', 'afterRead', 'beforeWrite', 'afterWrite'];

export const createFakeDb = (rows = {}) => {
  const table = new Map(Object.entries(rows));
  const holds = new Map(POINTS.map((point) => [point, []]));
  const db = { reads: 0, writes: 0 };

  const pass = async (point) => {
    const hold = holds.get(point).shift();
    if (!hold) return;
    hold.arrive();
    await hold.released;
  };
  // 다음에 그 자리를 지나는 호출 하나를 멈춘다. reached를 기다린 뒤 다른 일을 하고 release()로 풀어 준다.
  const holdNext = (point) => {
    if (!holds.has(point)) throw new Error(`멈출 수 없는 자리: ${point}`);
    const [reached, released] = [Promise.withResolvers(), Promise.withResolvers()];
    holds.get(point).push({ arrive: reached.resolve, released: released.promise });
    return { reached: reached.promise, release: released.resolve };
  };

  return Object.assign(db, {
    holdNext,
    find: async (id) => {
      db.reads += 1;
      await pass('beforeRead');
      const row = structuredClone(table.get(String(id)) ?? null);
      await pass('afterRead');
      return row;
    },
    save: async (id, row) => {
      db.writes += 1;
      await pass('beforeWrite');
      table.set(String(id), structuredClone(row));
      await pass('afterWrite');
    },
  });
};
