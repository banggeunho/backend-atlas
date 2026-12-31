import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { callModel, events, fakeModel } from '../llm-common/fake-model.mjs';

export async function serve(handler) {
  const server = createServer(handler);
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

async function whole(url, res) {
  let text = '';
  for await (const event of callModel(url)) text += event.text ?? '';
  res.end(`data: ${JSON.stringify({ text })}\n\n`);
}

async function flow(url, res) {
  for await (const event of callModel(url)) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end();
}

async function watch(url) {
  const start = performance.now();
  let first;
  for await (const event of events((await fetch(url)).body)) if (event.text) first ??= performance.now() - start;
  return { first, last: performance.now() - start };
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}초`;

export async function timing(send) {
  const model = await fakeModel({ first: 500, each: 25, count: 200 });
  const app = await serve((req, res) => send(model.url, res));
  const seen = await watch(app.url);
  app.close();
  await model.close();
  return seen;
}

// 표 1. 다 받아서 보낼 때와 오는 대로 보낼 때, 손님이 본 시각.
export async function T1() {
  const rows = [];
  for (const [name, send] of [['다 받아서 보냄', whole], ['오는 대로 보냄', flow]]) {
    const { first, last } = await timing(send);
    rows.push([name, seconds(first), seconds(last)]);
  }
  return rows;
}

async function flowUntilGone(url, res) {
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  for await (const event of callModel(url, stop.signal)) res.write(`data: ${JSON.stringify(event)}\n\n`);
  res.end();
}

export async function leave(send) {
  const model = await fakeModel({ first: 200, each: 20, count: 200 });
  const app = await serve((req, res) => send(model.url, res).catch(() => {}));
  const gone = new AbortController();
  const page = await fetch(app.url, { signal: gone.signal });
  let seen = 0;
  for await (const event of events(page.body)) { seen += 1; if (seen === 40) break; }
  gone.abort();
  await sleep(4200);
  const [made] = model.made;
  app.close();
  await model.close();
  return { seen, made };
}

// 표 2. 손님이 40조각을 보고 떠났을 때 모델이 만든 조각.
export async function T2() {
  const rows = [];
  for (const [name, send] of [['떠난 것을 모름', flow], ['떠나면 모델도 끊음', flowUntilGone]]) {
    const { seen, made } = await leave(send);
    rows.push([name, `${seen}개`, `${made}개`]);
  }
  return rows;
}
