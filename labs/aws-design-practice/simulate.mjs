import { COUNTRIES, GROUPS } from './assumptions.mjs';

// 만료됐거나 없으면 now에 새로 저장한다. 저장된 것을 썼으면 true다.
const createStore = (ttl) => {
  const until = new Map();
  return (key, now) => {
    if (until.get(key) > now) return true;
    until.set(key, now + ttl);
    return false;
  };
};

const pickProduct = (next) => {
  const popular = next() < GROUPS[0].share;
  return popular ? Math.floor(next() * GROUPS[0].products) : GROUPS[0].products + Math.floor(next() * GROUPS[1].products);
};

const createArrivals = (requests, next) => {
  const total = COUNTRIES.reduce((sum, { id }) => sum + requests[id], 0);
  const pickCountry = () => {
    let left = next() * total;
    return COUNTRIES.find(({ id }) => (left -= requests[id]) < 0) ?? COUNTRIES[0];
  };
  let now = 0;
  return () => {
    now += -Math.log(1 - next()) / total;
    const country = pickCountry();
    return { now, country, cache: Math.floor(next() * country.caches), product: pickProduct(next) };
  };
};

// shield를 켜면 해외의 미스가 서울의 캐시를 더 거친다. 서울의 캐시는 한국이 쓰는 캐시와 같은 곳이다.
// 가까운 캐시는 서울의 캐시에서 받은 화면도 처음부터 ttl만큼 저장한다고 본다.
// shared는 나라와 상관없이 같은 본문이라 나라별로 나눠 저장하지 않는다는 뜻이다.
export const simulate = ({ requests, ttl, shield = false, shared = false, seconds, warmup, next }) => {
  const arrive = createArrivals(requests, next);
  const near = createStore(ttl);
  const counts = Object.fromEntries(COUNTRIES.map(({ id }) => [id, { total: 0, hits: 0, origin: 0 }]));
  for (let request = arrive(); request.now < warmup + seconds; request = arrive()) {
    const { now, country, cache, product } = request;
    const key = shared ? product : `${country.id}/${product}`;
    const hit = near(`${country.id}${cache}/${key}`, now);
    const throughShield = shield && country.id !== 'kr';
    const stored = hit || (throughShield && near(`kr0/${key}`, now));
    if (now < warmup) continue;
    const count = counts[country.id];
    count.total += 1;
    count.hits += hit ? 1 : 0;
    count.origin += stored ? 0 : 1;
  }
  return counts;
};
