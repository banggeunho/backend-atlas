import { once } from 'node:events';
import { get } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { receive } from './receiver.mjs';

const { ROWS, RATE_MIB, PEOPLE = '1', MAX_MS = '50000' } = process.env;
const MIB = 1024 * 1024;
const BASE = 'http://node-streams-server:8080';

const isReady = async () => {
  const request = get(`${BASE}/health`, { agent: false });
  const outcome = await Promise.race([once(request, 'response'), pause(1_000, [])]).catch(() => []);
  request.destroy();
  return outcome[0]?.statusCode === 200;
};
const waitReady = async (left = 50) => {
  if (await isReady()) return;
  if (left === 0) throw new Error('서버가 준비되지 않음');
  await pause(200);
  await waitReady(left - 1);
};

const options = {
  bytesPerSecond: RATE_MIB ? Number(RATE_MIB) * MIB : Infinity,
  maxMs: Number(MAX_MS),
};
await waitReady();
const marks = [1_000, 3_000, 5_000, 10_000, 20_000];
const seen = {};
const onProgress = (bytes, ms) => {
  const mark = marks.find((m) => ms >= m && !(m in seen));
  if (mark) seen[mark] = Math.round((bytes / MIB) * 10) / 10;
};
const people = Array.from({ length: Number(PEOPLE) }, (_, i) =>
  receive(`${BASE}/export?rows=${ROWS}`, i ? options : { ...options, onProgress })
    .catch((error) => ({ end: error.code ?? error.message, bytes: 0 })));
const results = await Promise.all(people);
console.log(JSON.stringify({ received: results.slice(0, 3), complete: results.filter((r) => r.end === 'complete').length, seenMiB: seen }));
