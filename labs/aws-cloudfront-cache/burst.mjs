import { close, get, takeOriginCount, waitUntilReady } from './client.mjs';

const REQUESTS = 50;
const POLICIES = [
  ['합치지 않음', 8101],
  ['같은 키를 합침', 8102],
  ['합침, 키에 세션 추가', 8103],
];

const run = async (port) => {
  await takeOriginCount();
  await Promise.all(Array.from({ length: REQUESTS }, (_, i) => get(port, '/slow', { session: `m${i}` })));
  return takeOriginCount();
};

await waitUntilReady();
console.log(`캐시가 빈 상태에서 동시에 ${REQUESTS}건, 오리진은 1초 뒤 응답\n`);
console.log('캐시 설정\t오리진 요청');
for (const [name, port] of POLICIES) console.log(`${name}\t${await run(port)}`);
close();
