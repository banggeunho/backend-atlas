// lab.test.mjs가 컨테이너 안에서 실행하는 장면. 원고의 조회 코드로 다섯 상황을 차례로 지난다.
import { connect, host, infoOf, outcome, report, waitUntil } from '../redis-common/client.mjs';
import { createFakeDb } from '../redis-common/fake-db.mjs';
import { openChapter } from '../redis-common/manuscript.mjs';

const book = openChapter('redis/00-overview');
const watcher = await connect();
const client = await connect({ commandOptions: { timeout: 100, rejectInFlight: true }, disableOfflineQueue: true });
const db = createFakeDb({ 42: { name: '운동화', price: 12_000 } });
const { findProduct } = await book.evaluate('캐시를 먼저 보고 없으면 DB로', { client, db }, ['findProduct']);

const callsOf = async () => Object.fromEntries(Object.entries(await infoOf(watcher, 'commandstats'))
  .filter(([name]) => ['cmdstat_get', 'cmdstat_set'].includes(name)).map(([name, line]) => [name.slice(8).toUpperCase(), Number(line.match(/calls=(\d+)/)[1])]));
const visit = async (name) => {
  await watcher.sendCommand(['CONFIG', 'RESETSTAT']);
  const before = db.reads;
  const { price } = await findProduct(42);
  return { name, commands: await callsOf(), db: db.reads - before, price };
};

const run = async () => {
  const seen = [await visit('빈 캐시에서 처음'), await visit('바로 다시')];
  const ttl = await watcher.ttl('product:42');
  await db.save(42, { name: '운동화', price: 10_000 });
  seen.push(await visit('가격을 내린 뒤'));
  await watcher.pExpire('product:42', 20);
  await waitUntil(async () => !(await watcher.exists('product:42')), '만료');
  seen.push(await visit('만료된 뒤'));
  const before = db.reads;
  await host('pause');
  const startedAt = performance.now();
  const answer = await outcome(findProduct(42));
  const waited = performance.now() - startedAt;
  await host('resume');
  return { seen, ttl, down: { ok: answer.ok, name: answer.name, message: answer.message, waited, db: db.reads - before } };
};

report(await run());
process.exit(0);
