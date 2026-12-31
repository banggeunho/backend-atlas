// 가짜 사이트에 수집 요청을 보내고 사이트의 기록으로 센다.
import { createServer } from 'node:http';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { isAllowed, rulesFor } from '../collect-common/robots.mjs';
import { named } from '../dtx-common/databases.mjs';
import { report, session, sleep } from '../tx-common/session.mjs';

const book = openChapter('data-collection/05-polite-collection');
const { policyOf } = await book.evaluate('robots.txt의 답으로 정하기', {}, ['policyOf']);
const sql = named(book.codeOf('상대 서버의 차례를 하나만 주기'));
const NAME = 'AtlasBot';
const get = (url, options = {}) => fetch(url, { redirect: 'manual', headers: { 'user-agent': `${NAME}/1.0 (+https://bot.example/)` }, ...options });
const middle = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// 요청을 하나씩 처리하는 사이트. 수집 요청이 동시에 몇 개 와 있었는지 센다.
const startSite = async ({ robots = 200, work = 0 } = {}) => {
  const seen = { pages: 0, now: 0, most: 0 };
  let line = Promise.resolve();
  const server = createServer(async (request, response) => {
    if (request.url === '/robots.txt') {
      if (robots === null) return request.socket.destroy();
      response.writeHead(robots);
      return response.end(robots === 200 ? 'User-agent: *\nDisallow: /private/' : '');
    }
    const collecting = !request.url.startsWith('/customer');
    if (collecting) { seen.pages += 1; seen.now += 1; seen.most = Math.max(seen.most, seen.now); }
    line = line.then(() => sleep(work));
    await line;
    if (collecting) seen.now -= 1;
    return response.end('ok');
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { seen, url: `http://127.0.0.1:${server.address().port}`, stop: () => { server.closeAllConnections(); return new Promise((resolve) => { server.close(resolve); }); } };
};

const PAGES = [...Array.from({ length: 40 }, (_, i) => `/item/${i}`), ...Array.from({ length: 10 }, (_, i) => `/private/${i}`)];
const readRobots = async (site) => {
  try {
    const answer = await get(`${site.url}/robots.txt`);
    return { status: answer.status, text: await answer.text() };
  } catch {
    return { status: null, text: '' };
  }
};
const robots = async () => {
  const careless = (status) => (status === 200 ? 'rules' : 'all');
  const rows = [];
  for (const status of [200, 404, 403, 503, null]) {
    const counts = [];
    for (const choose of [careless, policyOf]) {
      const site = await startSite({ robots: status });
      const { status: got, text } = await readRobots(site);
      const policy = choose(got);
      const rules = policy === 'rules' ? rulesFor(text, NAME) : [];
      for (const page of ['stop', 'wait'].includes(policy) ? [] : PAGES.filter((path) => isAllowed(rules, path))) await (await get(site.url + page)).text();
      counts.push(site.seen.pages);
      await site.stop();
    }
    rows.push(counts);
  }
  return rows;
};

const openHost = async () => {
  const db = await session('admin');
  await db.rows(`DROP TABLE IF EXISTS host; CREATE TABLE host (name text PRIMARY KEY, turn int NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(),
    busy_until timestamptz NOT NULL DEFAULT '-infinity', stopped_at timestamptz, reason text); INSERT INTO host (name) VALUES ('ra')`);
  return db;
};
const takeHost = async (db, until) => {
  while (Date.now() < until) {
    const got = await db.one(sql.takeHost, ['ra']);
    if (got) return got.turn;
    await sleep(10);
  }
  return null;
};
const politely = async (site, until, gap) => {
  const db = await session('worker');
  for (let turn = await takeHost(db, until); turn !== null; turn = await takeHost(db, until)) {
    await (await get(`${site.url}/item/1`)).text();
    await db.rows(sql.doneHost, ['ra', turn, gap]);
  }
  await db.end();
};
const greedily = async (site, until) => { while (Date.now() < until) await (await get(`${site.url}/item/1`)).text(); };

const load = async (way) => {
  const admin = await openHost();
  const site = await startSite({ work: 50 });
  const until = Date.now() + 6000;
  const crowd = { none: () => [], greedy: () => Array.from({ length: 8 }, () => greedily(site, until)), polite: () => Array.from({ length: 4 }, () => politely(site, until, 500)) }[way]();
  const waits = [];
  await sleep(300);
  while (Date.now() < until - 500) {
    const start = performance.now();
    await (await fetch(`${site.url}/customer`)).text();
    waits.push(performance.now() - start);
    await sleep(137);
  }
  await Promise.all(crowd);
  await Promise.all([site.stop(), admin.end()]);
  return { most: site.seen.most, wait: Math.round(middle(waits)) };
};

// 우리가 기다리기를 그만둬도 상대는 처리하고 있다. 쉬는 시간에 따라 상대가 센 동시 요청이 달라진다.
const timeouts = async (gap) => {
  const site = await startSite({ work: 400 });
  for (let i = 0; i < 3; i += 1) {
    await get(`${site.url}/item/1`, { signal: AbortSignal.timeout(100) }).catch(() => {});
    await sleep(Number(gap));
  }
  await sleep(1300);
  await site.stop();
  return site.seen.most;
};

const stopped = async () => {
  const db = await openHost();
  const turn = (await db.one(sql.takeHost, ['ra'])).turn;
  const together = (await db.run(sql.takeHost, ['ra'])).count;
  await db.rows(sql.stopHost, ['ra', '403']);
  await db.rows(sql.doneHost, ['ra', turn, 0]);
  const afterStop = (await db.run(sql.takeHost, ['ra'])).count;
  await db.rows('UPDATE host SET stopped_at = NULL');
  const released = (await db.run(sql.takeHost, ['ra'])).count;
  const late = (await db.run(sql.doneHost, ['ra', turn, 0])).count;
  await db.end();
  return { together, afterStop, released, late };
};

const scenes = { robots, load, timeouts, stopped };
const [name, ...args] = process.argv.slice(2);
report(await scenes[name](...args));
