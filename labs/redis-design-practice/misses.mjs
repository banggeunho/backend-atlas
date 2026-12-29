// 시계를 움직여, 흩어진 조회에서 DB로 가는 조회를 초마다 센다. 서버를 쓰지 않는다.
// filled가 true면 만료가 고르게 흩어진 상태에서, false면 빈 캐시에서 시작한다.
export const missesBySecond = ({ items, perSecond, ttl, seconds, random, spread = 0, filled = true }) => {
  const gap = items / perSecond;
  const expiresAt = Float64Array.from({ length: items }, () => (filled ? random() * (ttl + gap) - gap : 0));
  const misses = new Array(seconds).fill(0);
  const read = (now) => {
    const item = Math.floor(random() * items);
    if (expiresAt[item] > now) return;
    expiresAt[item] = now + ttl + Math.floor(random() * spread);
    misses[Math.floor(now)] += 1;
  };
  for (let n = 0; n < seconds * perSecond; n += 1) read(n / perSecond);
  return misses;
};
export const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;
