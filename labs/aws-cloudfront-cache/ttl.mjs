// CloudFront 개발자 안내서의 TTL 표를 옮긴 함수. 단위는 초.
// age: s-maxage, max-age, Expires 순으로 고른 값
// noStore: no-cache, no-store, private 중 하나
export function edgeTtl(origin, policy) {
  const { min, max } = policy;
  if (origin.noStore) return min;
  if (origin.age === undefined) {
    return Math.max(min, policy.default);
  }
  const ttl = Math.max(origin.age, min);
  return Math.min(ttl, max);
}
