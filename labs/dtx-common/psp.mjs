// 고장을 정해서 낼 수 있는 가짜 결제사. 자기 기록을 따로 두어 우리 기록과 견준다.
import { createServer } from 'node:http';

const readBody = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
};
const gate = () => {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { open, opened };
};

// keyLife: 멱등키의 기록을 두는 시간(ms). clock: 시각을 주입한다.
export const startPsp = async ({ keyLife = Infinity, clock = Date.now } = {}) => {
  const payments = [];
  let received = 0;
  const keys = new Map();
  const faults = [];
  const known = (key) => {
    const saved = keys.get(key);
    return saved && clock() - saved.at < keyLife ? saved : undefined;
  };

  const declined = new Set();
  const charge = ({ orderId, amount }) => {
    if (declined.has(orderId)) return { status: 402, body: { code: 'DECLINED' } };
    const payment = { id: `pay_${payments.length + 1}`, orderId, amount, status: 'paid' };
    payments.push(payment);
    return { status: 200, body: payment };
  };
  const handle = async (key, text, fault) => {
    const saved = known(key);
    if (saved && saved.text !== text) return { status: 422, body: { code: 'KEY_REUSED' } };
    if (saved?.reply) return saved.reply;
    if (saved) return { status: 409, body: { code: 'IN_PROGRESS' } };
    const entry = { at: clock(), text };
    keys.set(key, entry);
    await fault?.hold?.opened;
    const order = JSON.parse(text);
    const done = charge(order);
    entry.reply = fault?.reply ? { status: fault.reply, body: { code: 'FAULT' } } : done;
    return entry.reply;
  };

  const send = (response, { status, body }) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://psp');
    if (request.method === 'GET') {
      const found = payments.filter((payment) => String(payment.orderId) === url.searchParams.get('orderId'));
      return send(response, found.length ? { status: 200, body: found } : { status: 404, body: { code: 'NOT_FOUND' } });
    }
    if (request.method === 'DELETE') {
      const paid = payments.filter((payment) => String(payment.orderId) === url.searchParams.get('orderId') && payment.status === 'paid');
      for (const payment of paid) payment.status = 'cancelled';
      return send(response, { status: paid.length ? 200 : 404, body: {} });
    }
    received += 1;
    const fault = faults.shift();
    if (fault?.kind === 'lostRequest') return request.socket.destroy();
    const reply = await handle(request.headers['idempotency-key'], await readBody(request), fault);
    fault?.done?.open();
    if (fault?.kind === 'lostReply') return request.socket.destroy();
    return send(response, reply);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    payments,
    received: () => received,
    paidFor: (orderId) => payments.filter((payment) => payment.orderId === orderId).length,
    chargedTo: (orderId) => payments.filter((payment) => payment.orderId === orderId && payment.status === 'paid').reduce((sum, payment) => sum + payment.amount, 0),
    decline: (orderId) => { declined.add(orderId); },
    // 다음 요청 하나에만 고장을 낸다. failWith는 결제를 하고도 오류로 답한다.
    loseRequest: () => { faults.push({ kind: 'lostRequest' }); },
    loseReply: () => { faults.push({ kind: 'lostReply' }); },
    failWith: (reply) => { faults.push({ kind: 'reply', reply }); },
    // 요청은 받았지만 release를 부를 때까지 처리하지 않는다.
    holdNext: () => {
      const [hold, done] = [gate(), gate()];
      faults.push({ kind: 'hold', hold, done });
      return { release: async () => { hold.open(); await done.opened; } };
    },
    close: () => { server.closeAllConnections(); server.close(); },
  };
};

// 답을 받지 못하면 null을 돌려준다.
export const askCharge = async (url, key, order, limit = 300) => {
  try {
    const response = await fetch(`${url}/payments`, {
      method: 'POST', body: JSON.stringify(order), signal: AbortSignal.timeout(limit),
      headers: { 'idempotency-key': key, connection: 'close' },
    });
    return { status: response.status, body: await response.json() };
  } catch {
    return null;
  }
};
export const lookUp = async (url, orderId) => {
  const response = await fetch(`${url}/payments?orderId=${orderId}`, { headers: { connection: 'close' } });
  return { status: response.status, body: await response.json() };
};
// 결제가 있으면 취소한다. 없으면 404이고 그 번호를 막아 주지 않는다.
export const cancelCharge = async (url, orderId) => (await fetch(`${url}/payments?orderId=${orderId}`, { method: 'DELETE', headers: { connection: 'close' } })).status;
