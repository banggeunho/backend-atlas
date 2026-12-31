// 서버를 자식으로 띄우고 방문을 흉내 낸다.
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Agent, get } from 'node:http';

export const startServer = async (env, execArgv = ['--expose-gc']) => {
  const child = fork(new URL('./server.mjs', import.meta.url), { env: { ...process.env, ...env }, execArgv, silent: true });
  const errors = [];
  child.stderr.on('data', (data) => errors.push(data));
  const [{ port }] = await once(child, 'message');
  const ask = async (message) => {
    child.send(message);
    const [{ answer }] = await once(child, 'message');
    return answer;
  };
  return { child, port, ask, errors: () => Buffer.concat(errors).toString() };
};

const agent = new Agent({ keepAlive: true, maxSockets: 20 });

const viewItem = async (port, id) => {
  const [response] = await once(get({ port, agent, timeout: 5_000, path: `/items?id=${id}&visitor=${randomUUID()}` }), 'response');
  if (response.statusCode !== 200) throw new Error(`상품 화면 ${response.statusCode}`);
  await once(response.resume(), 'end');
};
// 가격 알림을 열었다가 바로 떠난다
const watchAndLeave = async (port, id) => {
  const request = get({ port, agent: false, timeout: 5_000, path: `/prices?id=${id}` });
  await once(request, 'response');
  request.on('error', () => {});
  request.destroy();
};

const EVERY = 20;
const visit = async (port, id) => {
  await viewItem(port, id);
  if (id % EVERY === 0) await watchAndLeave(port, id);
};

export const visitMany = async (port, count) => {
  const ids = Array.from({ length: count }, (_, i) => i + 1).values();
  const run = async () => {
    for (const id of ids) await visit(port, id);
  };
  await Promise.all(Array.from({ length: 20 }, run));
};
