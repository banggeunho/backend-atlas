import { COUNTRIES, EDGE_RTT, GROUPS, RENDER_MS } from './assumptions.mjs';

const DAYS = 30;
const FREE_PATHS = 1_000;
const PATH_PRICE = 0.005;
const sum = (values) => values.reduce((a, b) => a + b, 0);

// 저장된 동안 오는 요청이 n건이면 미스는 n + 1건 가운데 한 건이다.
export const hitRatio = (perSecond, ttl) => (perSecond * ttl) / (perSecond * ttl + 1);

export const countryHitRatio = (requests, caches, ttl) =>
  sum(GROUPS.map(({ products, share }) => share * hitRatio((requests * share) / products / caches, ttl)));

// 새 연결의 첫 응답: 엣지까지 세 번 왕복하고, 미스면 맺어 둔 연결로 서울에 한 번 다녀온다.
export const firstResponse = (hit, rtt) => 3 * EDGE_RTT + (1 - hit) * (rtt + RENDER_MS);

export const estimateCountries = (a) =>
  COUNTRIES.map(({ id, name, caches, rtt }) => {
    const hit = countryHitRatio(a[id], id === 'us' ? a.usCaches : caches, a.ttl);
    return { name, requests: a[id], hit, origin: a[id] * (1 - hit), response: firstResponse(hit, rtt) };
  });

// 가용 영역 하나가 멈춰도 나머지가 모두 처리하도록 영역마다 같은 수를 둔다.
export const serversPerZone = (requests, { perServer, zones }) =>
  Math.ceil(Math.ceil(requests / perServer) / (zones - 1));

export const estimateWhole = (a) => {
  const origin = sum(estimateCountries(a).map((country) => country.origin)) + a.api;
  const paths = a.prices * DAYS;
  const zoneServers = serversPerZone(origin, a);
  const reused = a.pay * a.payTime;
  return {
    origin,
    servers: zoneServers * a.zones,
    reused,
    reusedPerServer: Math.ceil(reused / (zoneServers * (a.zones - 1))), // 영역 하나가 멈췄을 때
    piled: a.pay * (a.payTime + a.payIdle),
    paths,
    pathCost: Math.max(0, paths - FREE_PATHS) * PATH_PRICE,
  };
};
