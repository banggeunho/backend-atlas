// 사용: node lab.mjs modes | long | errors | book(원고의 코드로 한꺼번에와 차례로를 비교)
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createQueue, startBackend } from './backend.mjs';

const start = async ({ SERVER = './server.mjs', ...env }) => {
  const child = fork(new URL(SERVER, import.meta.url), { env: { ...process.env, ...env }, silent: true });
  const lines = [];
  child.stderr.on('data', (data) => lines.push(...data.toString().trim().split('\n')));
  const ended = once(child, 'exit').then(([code, signal]) => ({ code: code ?? signal, at: performance.now() }));
  const [{ port }] = await once(child, 'message');
  return { child, port, lines, ended };
};
const request = async (port, path, ms = 10_000) => {
  try {
    const [response] = await once(get({ port, path, agent: false, signal: AbortSignal.timeout(ms) }), 'response');
    await once(response.resume(), 'end');
    return response.statusCode === 200 ? 'ok' : 'failed';
  } catch (error) {
    return error.code === 'ECONNREFUSED' ? 'refused' : error.name === 'AbortError' ? 'timeout' : 'cut';
  }
};
const count = (list) => Object.fromEntries(Object.entries(Object.groupBy(list, (x) => x)).map(([k, v]) => [k, v.length]));
const halfWritten = (writes, prefix) => {
  const saved = writes.map(({ text }) => text).filter((text) => text.startsWith(prefix));
  return saved.filter((text) => text.endsWith(':1') && !saved.includes(text.replace(/:1$/, ':2'))).length;
};

const mode = async (MODE, SERVER) => {
  const queue = createQueue({ hiddenMs: 60_000 });
  const backend = await startBackend(queue);
  for (let i = 0; i < 200; i += 1) queue.put({ id: `job-${i}` });
  const server = await start({ MODE, SERVER, BACKEND: backend.port });
  const orders = [];
  const sending = setInterval(() => orders.push(request(server.port, `/order?id=${orders.length}`)), 50);
  await sleep(2_500);
  const stoppedAt = performance.now();
  server.child.kill('SIGTERM');
  const { code, at } = await Promise.race([server.ended, sleep(15_000, { code: '15초 넘김', at: performance.now() + 15_000 })]);
  clearInterval(sending);
  await sleep(100);
  const results = count(await Promise.all(orders));
  console.log([MODE, `${((at - stoppedAt) / 1000).toFixed(1)}초`, `코드 ${code}`, `주문 ${JSON.stringify(results)}`, `큐에서 받고 못 끝냄 ${queue.unfinished()}`,
    `반만 저장: 주문 ${halfWritten(backend.writes, 'order')} 작업 ${halfWritten(backend.writes, 'job')} 예약 ${halfWritten(backend.writes, 'schedule')}`].join('\t'));
  console.log(`  로그 ${JSON.stringify(count(server.lines))}`);
  server.child.kill('SIGKILL');
  backend.close();
};

// 0.25초짜리 단계 40개(10초)를 하는 도중에 멈추고, 새 서버가 이어받게 한다
const long = async (name, env) => {
  const queue = createQueue({ hiddenMs: 12_000 });
  const backend = await startBackend(queue);
  queue.put({ id: 'long', steps: 40, stepMs: 230 });
  const old = await start({ ...env, BACKEND: backend.port });
  await sleep(4_000);
  const stoppedAt = performance.now();
  old.child.kill('SIGTERM');
  const { code, at } = await old.ended;
  const next = await start({ MODE: 'ordered', BACKEND: backend.port });
  while (!queue.log.some(({ type }) => type === 'ack')) await sleep(50);
  const steps = backend.writes.filter(({ text }) => text.startsWith('long/')).map(({ text }) => text);
  const again = queue.log.filter(({ type }) => type === 'receive')[1];
  const seconds = (t) => ((t - stoppedAt) / 1000).toFixed(1);
  console.log([name, `종료 ${seconds(at)}초, 코드 ${code}`, `다시 받음 ${again ? seconds(again.at) : '-'}초`, `작업 끝 ${seconds(queue.log.at(-1).at)}초`,
    `실행한 단계 ${steps.length}, 되풀이 ${steps.length - new Set(steps).size}`].join('\t'));
  console.log(`  로그 ${JSON.stringify(old.lines)}`);
  next.child.kill('SIGKILL');
  backend.close();
};

const errors = async (ERRORS) => {
  const backend = await startBackend(createQueue({ hiddenMs: 60_000 }));
  let server = await start({ ERRORS, BACKEND: backend.port });
  let restarts = 0;
  const sendBuggy = async () => {
    await request(server.port, '/buggy');
    const dead = await Promise.race([server.ended, sleep(200)]);
    if (!dead) return;
    restarts += 1;
    console.log(`  끝남, 코드 ${dead.code}`, server.lines.find((l) => l.startsWith('잡히지')));
    server = await start({ ERRORS, BACKEND: backend.port });
  };
  for (let i = 0; i < 10; i += 1) await sendBuggy();
  const orders = await Promise.all(Array.from({ length: 20 }, (_, i) => request(server.port, `/order?id=${i}`, 3_000)));
  console.log([ERRORS, `다시 시작 ${restarts}`, `헬스 ${await request(server.port, '/health', 1_000)}`, `주문 ${JSON.stringify(count(orders))}`].join('\t'));
  server.child.kill('SIGKILL');
  backend.close();
};

const RUNS = {
  modes: async () => { for (const m of ['now', 'http', 'together', 'ordered']) await mode(m); },
  book: async () => { for (const m of ['together', 'ordered']) await mode(m, './book.mjs'); },
  long: async () => {
    await long('바로 종료', { MODE: 'now' });
    await long('끝까지, 제한 3초', { LIMIT: 3_000 });
    await long('끝까지, 제한 8초', { LIMIT: 8_000 });
    await long('넘기고 종료', { LIMIT: 3_000, LONG: 'handover' });
  },
  errors: async () => { for (const e of ['ignore', 'exit']) await errors(e); },
};
await RUNS[process.argv[2]]();
process.exit(0);
