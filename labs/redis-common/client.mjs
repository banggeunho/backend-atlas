// 캐시 서버에 붙고, 순서를 정하고, 통신을 끊는다. Node.js 컨테이너 안에서 쓴다.
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from 'redis';

export { createClient, sleep };
export const product = process.env.PRODUCT;
export const urlOf = (index = 1) => `redis://s${index}:6379`;

// 마지막 줄에 결과를 적는다. 호스트의 lab.run()이 이 줄을 읽는다.
export const report = (value) => console.log(JSON.stringify(value));

export const connect = async (options = {}) => {
  const client = createClient({ url: urlOf(), ...options });
  client.on('error', (error) => { client.lastError = error; });
  await client.connect();
  return client;
};

// 실패도 값으로 바꾼다. 실습 코드의 실수(TypeError 등)는 그대로 던진다.
const isMistake = (error) => [TypeError, ReferenceError, SyntaxError].some((type) => error instanceof type);
export const outcome = async (promise) => {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    if (isMistake(error)) throw error;
    return { ok: false, name: error.constructor.name, message: error.message };
  }
};

export const waitUntil = async (check, what, limit = 10_000) => {
  const until = Date.now() + limit;
  while (Date.now() < until) {
    const found = await check();
    if (found) return found;
    await sleep(5);
  }
  throw new Error(`기다렸지만 되지 않음: ${what}`);
};

export const infoOf = async (client, section) =>
  Object.fromEntries((await client.info(section)).split('\r\n').filter((line) => line.includes(':')).map((line) => {
    const at = line.indexOf(':');
    return [line.slice(0, at), line.slice(at + 1)];
  }));

// 호스트에 캐시 서버의 멈춤(pause), 재개(resume), 강제 종료(kill), 정상 종료(shutdown), 켜기(start)를 부탁한다.
export const host = async (action, index = 1) => {
  const answered = new Promise((resolve) => { process.stdin.once('data', (data) => { process.stdin.pause(); resolve(String(data).trim()); }); });
  process.stdin.resume();
  console.log(`@@host ${action} ${index}`);
  const answer = await answered;
  if (answer !== 'ok') throw new Error(`호스트의 ${action} 실패: ${answer}`);
};

// 클라이언트와 캐시 서버 사이의 중간 다리.
// cut: 연결을 끊음, refuse: 새 연결을 거절, holdReplies: 응답만 버림, holdRequests: 명령만 버림
export const openBridge = async (index = 1) => {
  const pairs = new Set();
  const bridge = { holdReplies: false, holdRequests: false };
  const pass = (from, to, held) => from.on('data', (data) => { if (!held()) to.write(data); });
  const server = net.createServer((client) => {
    const cache = net.connect(6379, `s${index}`);
    const pair = [client, cache];
    pairs.add(pair);
    pass(client, cache, () => bridge.holdRequests);
    pass(cache, client, () => bridge.holdReplies);
    const close = () => { pair.forEach((socket) => socket.destroy()); pairs.delete(pair); };
    pair.forEach((socket) => socket.on('error', () => {}).on('close', close));
  });
  const listen = (port) => new Promise((resolve, reject) => { server.once('error', reject).listen(port, '127.0.0.1', resolve); });
  await listen(0);
  const { port } = server.address();
  const cut = () => [...pairs].flat().forEach((socket) => socket.destroy());
  return Object.assign(bridge, {
    url: `redis://127.0.0.1:${port}`,
    cut,
    refuse: () => { server.close(); cut(); },
    accept: () => listen(port),
    close: () => { server.close(); cut(); },
  });
};
