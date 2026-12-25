// load와 subscribe는 스스로 제한 시간을 두고, 넘으면 실패해야 한다.
export const createWatch = (deps) => {
  const { load, subscribe, random, log } = deps;

  // GET /api/orders/:id/events
  return async (res, userId, id) => {
    const mine = await load(userId, id);
    if (res.destroyed) return;
    if (!mine) return res.writeHead(404).end();
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
    });
    const retry = 1000 + random() * 4000;
    res.write(`retry: ${retry | 0}\n\n`);

    const stops = [];
    const onClose = (stop) =>
      res.destroyed ? stop() : stops.push(stop);
    res.on('close', () =>
      stops.forEach((stop) => stop()));

    let seen = -1;
    const send = (order) => {
      if (res.destroyed) return;
      if (order.version <= seen) return;
      seen = order.version;
      res.write(
        `data: ${JSON.stringify(order)}\n\n`);
    };
    let timer;
    const refresh = async () => {
      await load(userId, id)
        .then(send).catch(log);
      if (res.destroyed) return;
      timer = setTimeout(refresh, 30_000);
    };
    const beat = setInterval(
      () => res.write(':\n\n'), 15_000);
    onClose(() => clearInterval(beat));
    onClose(() => clearTimeout(timer));

    send(mine);
    await subscribe(id, send)
      .then(onClose, log);
    await refresh();
  };
};
