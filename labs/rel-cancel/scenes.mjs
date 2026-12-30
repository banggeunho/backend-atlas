// 답을 기다리다 떠난 손님의 조회가 DB에서 어떻게 되는지 본다. 컨테이너 안에서 돌린다.
import http from 'node:http';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { pg, report, session, sleep, waitUntil } from '../tx-common/session.mjs';

const book = openChapter('reliability/01-cancel');
const { signalOf } = await book.evaluate('손님이 떠난 것을 알기', {}, ['signalOf']);
const { runFor } = await book.evaluate('떠난 손님의 조회를 멈추기', {}, ['runFor']);
const admin = await session('admin');
// 1초 걸리는 조회. 끝까지 돌면 done에 한 줄을 남긴다.
await admin.rows('CREATE TABLE IF NOT EXISTS done (id int)');
const SLOW = 'WITH slow AS (SELECT pg_sleep(1)) INSERT INTO done SELECT 1 FROM slow';
const running = async (name = 'app') => (await admin.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND state = 'active'`, [name])).n;
const finished = async () => (await admin.one('SELECT count(*)::int AS n FROM done')).n;

const listen = async (handle) => {
  const server = http.createServer(handle).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return server;
};
// 손님 열 명이 0.3초를 기다리다 떠난다.
const visitAndLeave = (port) => Promise.all(Array.from({ length: 10 }, () =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) }).then((res) => res.text(), () => 'left')));

const trial = async (query, config = {}) => {
  await admin.rows('TRUNCATE done');
  const pool = new pg.Pool({ max: 5, application_name: 'app', ...config });
  pool.on('error', () => {});
  const server = await listen(async (req, res) => {
    const answer = await query(pool, res).then(() => 200, () => 500);
    res.writeHead(answer).end();
  });
  await visitAndLeave(server.address().port);
  await sleep(150);
  const after = await running();
  await waitUntil(async () => (await running()) === 0 && pool.waitingCount === 0, '모두 멈춤');
  await sleep(300);
  await waitUntil(async () => (await running()) === 0, '모두 멈춤');
  const seen = { after, finished: await finished() };
  server.close();
  await pool.end();
  return seen;
};

const scenes = {
  leaving: async () => ({
    ignore: await trial((pool) => pool.query(SLOW)),
    limit: await trial((pool) => pool.query(SLOW), { statement_timeout: 700 }),
    cancel: await trial((pool, res) => runFor({ pool, admin: admin.client, warn: () => {} }, signalOf(res), SLOW)),
  }),
  // 연결을 그냥 끊으면 DB는 언제 알아챌까
  cut: async () => {
    const seen = {};
    for (const interval of ['0', '100ms']) {
      await admin.rows('TRUNCATE done');
      const lone = await session('lone');
      await lone.rows(`SET client_connection_check_interval = '${interval}'`);
      lone.run(SLOW).catch(() => {});
      await waitUntil(async () => (await running('lone')) === 1, '시작');
      lone.client.connection.stream.destroy();
      await sleep(400);
      const after = await running('lone');
      await waitUntil(async () => (await running('lone')) === 0, '끝');
      seen[interval] = { after, finished: await finished() };
    }
    return seen;
  },
  // 취소한 연결을 다음 손님이 이어 써도 다음 조회가 끊기지 않는다
  reuse: async () => {
    const pool = new pg.Pool({ max: 1, application_name: 'app' });
    const results = [];
    for (let i = 0; i < 20; i += 1) {
      const left = new AbortController();
      const gone = runFor({ pool, admin: admin.client, warn: () => {} }, left.signal, 'SELECT pg_sleep(1)').then(() => 'done', () => 'stopped');
      setTimeout(() => left.abort(), 5 + i);
      const next = pool.query('SELECT pg_sleep(0.01)').then(() => 'ok', (error) => error.code);
      results.push(`${await gone}/${await next}`);
    }
    await pool.end();
    return [...new Set(results)];
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
