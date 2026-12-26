import { close, get, takeOriginCount, waitUntilReady } from './client.mjs';

const REQUESTS = 1000;
const MEMBERS = 200;
const CATEGORIES = ['shoes', 'bags', 'coats', 'hats'];
const CAMPAIGNS = 10;
const USD_SHARE = 0.3;
const POLICIES = [
  ['모두 넣음', 8081],
  ['세션 뺌', 8082],
  ['utm_source도 뺌', 8083],
  ['통화도 뺌', 8084],
];

// 실행할 때마다 같은 요청을 만드는 의사 난수(mulberry32)
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const makeRequests = (random) => {
  const pick = (n) => Math.floor(random() * n);
  const currencies = Array.from({ length: MEMBERS }, () => (random() < USD_SHARE ? 'USD' : 'KRW'));
  return Array.from({ length: REQUESTS }, () => {
    const member = pick(MEMBERS);
    return { member, currency: currencies[member], category: CATEGORIES[pick(CATEGORIES.length)], campaign: pick(CAMPAIGNS) };
  });
};

const isWrong = ({ body }, request) => body.category !== request.category || body.currency !== request.currency;

const run = async (port, requests) => {
  await takeOriginCount();
  let hits = 0;
  let wrong = 0;
  for (const request of requests) {
    const path = `/products?category=${request.category}&utm_source=mail${request.campaign}`;
    const response = await get(port, path, { session: `m${request.member}`, currency: request.currency });
    if (response.cache === 'HIT') hits += 1;
    if (isWrong(response, request)) wrong += 1;
  }
  return [`${((hits / REQUESTS) * 100).toFixed(1)}%`, await takeOriginCount(), wrong];
};

await waitUntilReady();
const requests = makeRequests(seeded(1));
const usd = requests.filter((r) => r.currency === 'USD').length;
console.log(`요청 ${REQUESTS}건(KRW ${REQUESTS - usd}, USD ${usd}), 회원 ${MEMBERS}명, utm_source ${CAMPAIGNS}가지\n`);
console.log('캐시 키\t히트율\t오리진 요청\t틀린 응답');
for (const [name, port] of POLICIES) console.log([name, ...(await run(port, requests))].join('\t'));
close();
