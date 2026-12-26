import { close, get, takeOriginCount, waitUntilReady } from './client.mjs';

const MEMBERS = 100;
const POLICIES = [
  ['private를 따름', 8091],
  ['무시하고 60초 저장', 8092],
  ['무시, 키에 세션 추가', 8093],
];

const run = async (port) => {
  await takeOriginCount();
  let others = 0;
  let cookies = 0;
  for (let i = 1; i <= MEMBERS; i += 1) {
    const session = `m${i}`;
    const { body, setCookie } = await get(port, '/me', { session });
    if (body.member !== session) others += 1;
    if (setCookie !== `session=${session}`) cookies += 1;
  }
  return [await takeOriginCount(), others, cookies];
};

await waitUntilReady();
console.log(`회원 ${MEMBERS}명이 /me를 한 번씩 요청\n`);
console.log('캐시 설정\t오리진 요청\t남의 화면\t남의 세션 쿠키');
for (const [name, port] of POLICIES) console.log([name, ...(await run(port))].join('\t'));
close();
