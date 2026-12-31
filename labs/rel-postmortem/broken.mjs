// 후기 서버를 세 가지로 고장 낸다. 고친 코드를 불러 무엇이 돌아오는지 본다.
import { createServer } from 'node:http';

const SLOW = 3_000;
const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
const answers = {
  error: (res) => { res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"고장"}'); },
  slow: (res) => { setTimeout(() => res.end('["좋아요"]'), SLOW); },
};
const closedPort = async () => {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve) => { server.close(resolve); });
  return port;
};

// 부른 결과와 걸린 시간을 적는다.
const watch = async (getReviews, port) => {
  let reported;
  const started = performance.now();
  const got = await getReviews(`http://127.0.0.1:${port}/`, (name) => { reported = name; }).then((value) => ({ value }), () => ({ failed: true }));
  const took = performance.now() - started;
  return { ...got, reported, took, seconds: Math.round(took / 1000) };
};

export const breakEach = async (getReviews) => {
  const seen = {};
  for (const [name, answer] of Object.entries(answers)) {
    const server = createServer((_, res) => answer(res));
    seen[name] = await watch(getReviews, await listen(server));
    server.closeAllConnections();
    server.close();
  }
  seen.gone = await watch(getReviews, await closedPort());
  return seen;
};
