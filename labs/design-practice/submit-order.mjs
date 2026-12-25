const TRIES = 2;
const FINAL = ['accepted', 'sold-out'];

export const createSubmit = (deps) => {
  const { fetch, sleep, random } = deps;

  const send = async (order, key) => {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(order),
      signal: AbortSignal.timeout(3000),
    });
    const body = await res.json();
    return { status: res.status, body };
  };

  const attempt = async (order, key) => {
    const { status, body } =
      await send(order, key)
        .catch(() => ({ status: 0 }));
    const known = [...FINAL, 'busy'];
    if (known.includes(body?.code))
      return body;
    if (status >= 400 && status < 500)
      return { code: 'rejected', status };
    return { code: 'unknown' };
  };

  return async (order, key) => {
    const codes = [];
    while (codes.length < TRIES) {
      if (codes.length)
        await sleep(2000 + random() * 3000);
      const got = await attempt(order, key);
      if (FINAL.includes(got.code))
        return got;
      codes.push(got.code);
      if (got.code === 'rejected') break;
    }
    if (codes.includes('unknown'))
      return { code: 'unknown' };
    return { code: codes.at(-1) };
  };
};
