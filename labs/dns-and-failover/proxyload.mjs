import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { getDirect, waitFor, waitForServers } from './ready.mjs';
import { NEW, writeZone } from './zone.mjs';

const CHANGE_AT = 4;
const END_AT = 25;
const agent = new http.Agent({ keepAlive: true });
const get = () => getDirect('http://proxy:8080/', { agent });

await waitForServers();
await waitFor('nginx', async () => (await get()) === 'old');
const start = Date.now();
const until = (second) => sleep(start + second * 1000 - Date.now());
const elapsed = () => ((Date.now() - start) / 1000).toFixed(1);

console.log(`nginx를 거친 요청, api의 TTL 10초, ${CHANGE_AT}초에 레코드 변경 예정`);
console.log('예정\t경과\t응답한 서버');

const change = until(CHANGE_AT).then(() => {
  writeZone({ serial: 2, api: NEW });
  console.log(`-- 경과 ${elapsed()}초: api를 새 서버로 변경 --`);
});

for (let second = 1; second <= END_AT; second += 2) {
  await until(second);
  console.log([second, elapsed(), await get()].join('\t'));
}
await change;
process.exit(0);
