// 번호 순서대로만 적용한다. 앞 번호가 비어 있으면 뒤 번호는 pending에서 기다린다.
export const createReceiver = ({ auth, apply, onStall = () => {}, schedule = setTimeout, waitMs = 3000, maxPending = 100 }) => {
  const pending = new Map();
  let waiting = false;
  let stalled = false;

  const drain = () => {
    while (pending.has(auth.lastId + 1)) {
      const event = pending.get(auth.lastId + 1);
      pending.delete(event.id);
      apply(event);
      auth.lastId = event.id;
    }
  };
  const stall = () => {
    if (stalled) return;
    stalled = true;
    onStall();
  };
  const watch = () => {
    if (waiting || !pending.size) return;
    waiting = true;
    const stuckAt = auth.lastId;
    schedule(() => {
      waiting = false;
      if (pending.size && auth.lastId === stuckAt) return stall();
      watch();
    }, waitMs);
  };

  return {
    receive(event) {
      if (event.id <= auth.lastId) return;
      pending.set(event.id, event);
      drain();
      if (pending.size > maxPending) return stall();
      watch();
    },
    // 최신 상태를 다시 읽은 뒤, 그 상태의 기준 번호에서 이어 간다
    reset(lastId) {
      auth.lastId = lastId;
      stalled = false;
      for (const id of pending.keys()) if (id <= lastId) pending.delete(id);
      drain();
      watch();
    },
    pendingSize: () => pending.size,
  };
};
