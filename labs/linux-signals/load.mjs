import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { send } from './request.mjs';
import { milliseconds, oneOf } from './settings.mjs';

// 사용법: node load.mjs <서버 주소> <new, reuse, once> [부하를 보내는 가장 긴 시간 ms]
const [origin, pace, longest = 120_000] = process.argv.slice(2);
const LONGEST_MS = milliseconds('가장 긴 시간', longest);
const READY_MS = 20_000;
const TIMEOUT_MS = 30_000;
const CONNECTIONS = 20;
const EVERY_MS = 100;
// 응답을 받은 연결이 다시 쓸 수 있게 돌아온 뒤 다음 요청을 보낸다.
const NEXT_MS = 5;

const waitUntilReady = async () => {
  const until = Date.now() + READY_MS;
  while (Date.now() < until) {
    if ((await send(`${origin}/health`, 1_000)).result === 'ok') return;
    await sleep(100);
  }
  throw new Error('서버가 준비되지 않음');
};

const order = async (agent) => {
  const record = await send(`${origin}/order`, TIMEOUT_MS, agent);
  // 첫 응답이 온 뒤에는 처리 중인 요청 수가 일정하다.
  if (record.result === 'ok') console.log('steady');
  return record;
};

// 시간이 다 되어 멈춘 부하로 재면 끊긴 요청이 0건으로 보인다.
const checkTime = (until) => {
  if (Date.now() >= until) throw new Error('서버가 멈추기 전에 부하가 끝남');
};

const sendNew = async (until) => {
  const pending = [];
  let open = true;
  while (open) {
    checkTime(until);
    pending.push(order().then((record) => {
      open &&= record.result === 'ok';
      return record;
    }));
    await sleep(EVERY_MS);
  }
  return Promise.all(pending);
};

const repeat = async (index, agent, until) => {
  await sleep(index * EVERY_MS);
  const records = [];
  do {
    checkTime(until);
    records.push(await order(agent));
    await sleep(NEXT_MS);
  } while (records.at(-1).result === 'ok');
  return records;
};

const sendReuse = async (until) => {
  const agent = new http.Agent({ keepAlive: true });
  const records = (await Promise.all(Array.from({ length: CONNECTIONS }, (_, index) => repeat(index, agent, until)))).flat();
  if (!records.some(({ reused }) => reused)) throw new Error('다시 쓴 연결이 없음');
  return records;
};

const sendOnce = async () => {
  const pending = send(`${origin}/order`, TIMEOUT_MS);
  await sleep(500);
  console.log('steady');
  return [await pending];
};

const run = oneOf('보내는 방법', pace, { new: sendNew, reuse: sendReuse, once: sendOnce });
await waitUntilReady();
const records = await run(Date.now() + LONGEST_MS);
records.forEach(({ startedAt, endedAt, result }) => console.log(`request ${startedAt} ${endedAt} ${result}`));
console.log('done');
process.exit(0);
