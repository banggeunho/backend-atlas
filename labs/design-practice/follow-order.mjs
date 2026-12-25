const CLOSED = 2;
const STOP = [401, 403, 404];

// 브라우저에서 주문 상태를 따라간다. check는 GET /api/orders/:id의 { status, order }를 돌려준다.
export const createFollow = (deps) => {
  const { open, check, sleep, random, onOrder, onStop, maxReopens = 5 } = deps;

  return (id) => {
    let reopens = 0;

    const connect = () => {
      const source = open(`/api/orders/${id}/events`);
      source.onmessage = (event) => {
        reopens = 0;
        const order = JSON.parse(event.data);
        onOrder(order);
        if (order.done) source.close();
      };
      source.onerror = () => (source.readyState === CLOSED ? recover() : undefined);
    };

    const recover = async () => {
      const { status, order } = await check(id).catch(() => ({ status: 0 }));
      if (STOP.includes(status)) return onStop(status);
      if (order) onOrder(order);
      if (order?.done) return undefined;
      if (reopens >= maxReopens) return onStop('retry-later');
      reopens += 1;
      await sleep(1000 + random() * 4000);
      return connect();
    };

    connect();
  };
};
