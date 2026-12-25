import { lookup } from 'node:dns/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  callFor, callMany, connect, countByServer, createClient, get, roundRobin,
} from './stock.mjs';

const plain = createClient('dns:///server:50051', roundRobin);
const aged = createClient('dns:///aged:50051', roundRobin);

// 표준 오류로 내는 줄은 run.sh가 읽는 신호다.
const ask = (signal) => console.error(signal);

const waitForCount = async (name, size) => {
  while ((await lookup(name, { all: true })).length !== size) await sleep(200);
};

// 늘리기 전에 응답한 서버의 이름
const original = new Map();

const report = async (label, group, client) => {
  const results = await callMany([client], 400);
  const counts = countByServer(results);
  if (!original.has(group)) original.set(group, new Set(counts.keys()));
  const pick = (isOld) =>
    [...counts].filter(([name]) => original.get(group).has(name) === isOld).map(([, n]) => n);
  const old = pick(true).sort((a, b) => b - a).join(' ');
  const fresh = pick(false).join(' ') || '0';
  console.log([label, old, fresh, results.filter((r) => r.code).length].join('\t'));
};

// 호출을 처리 중인 서버를 골라 신호를 보낸다.
const stopOne = async (label, signal) => {
  await waitForCount('server', 4);
  const client = createClient('dns:///server:50051', roundRobin);
  await connect(client);
  let last;
  const running = callFor([client], 3000, { workMs: 200 }, (r) => (last = r.servedBy ?? last));
  await sleep(1000);
  const target = last;
  const direct = createClient(`${target}:50051`);
  const { busy } = await get(direct, { workMs: -1 });
  direct.close();
  const signaledAt = Date.now();
  ask(`${signal} ${target}`);
  const results = await running;
  const mine = results.filter((r) => r.servedBy === target);
  const before = mine.filter((r) => r.at < signaledAt).length;
  const after = mine.filter((r) => r.at >= signaledAt).length;
  const failed = results.filter((r) => r.code).map((r) => r.code);
  const text = [...new Set(failed)].map((c) => `${c} ${failed.filter((f) => f === c).length}`);
  console.log([label, busy, before, after, text.join(', ') || '0'].join('\t'));
  client.close();
};

await Promise.all([connect(plain), connect(aged)]);
await sleep(300);
console.log('시점\t기존 3대\t새 서버\t실패');
await report('3대, 제한 없음', 'plain', plain);
await report('3대, 수명 3초', 'aged', aged);

ask('SCALE');
await Promise.all([waitForCount('server', 4), waitForCount('aged', 4)]);
await sleep(1000);
await report('4대 직후, 제한 없음', 'plain', plain);
await sleep(35000);
await report('36초 뒤, 제한 없음', 'plain', plain);
await report('36초 뒤, 수명 3초', 'aged', aged);

console.log('\n종료 방식\t직전 처리 중\t신호 전 응답\t신호 후 응답\t실패');
await stopOne('SIGTERM', 'TERM');
ask('RESTART');
await stopOne('SIGKILL', 'KILL');
process.exit(0);
