// AWS WAF의 평가 순서를 흉내 낸 축소판. 우선순위 숫자가 작은 규칙부터 본다.
const step = (result, rule, request) => {
  if (result.action || !rule.match(request, result.labels)) return result;
  (rule.labels ?? []).forEach((label) => result.labels.add(label));
  if (rule.action === 'COUNT') return { ...result, counted: [...result.counted, rule.name] };
  return { ...result, action: rule.action, rule: rule.name };
};

export const evaluate = (rules, request, defaultAction = 'ALLOW') => {
  const result = [...rules]
    .sort((a, b) => a.priority - b.priority)
    .reduce((acc, rule) => step(acc, rule, request), { action: null, rule: null, counted: [], labels: new Set() });
  return result.action ? result : { ...result, action: defaultAction, rule: 'Default_Action' };
};

// AWS는 요청률을 추정하고 반영이 늦다. 여기서는 순서를 재현하려고 정확히 센다.
export const createRateLimiter = ({ limit, windowMs, now = Date.now }) => {
  const hits = new Map();
  return (key) => {
    const at = now();
    const recent = [...(hits.get(key) ?? []).filter((t) => at - t < windowMs), at];
    hits.set(key, recent);
    return recent.length > limit;
  };
};

// 키로 쓸 값이 없으면 AWS처럼 그 요청에는 규칙을 적용하지 않는다.
export const rateRule = ({ name, priority, keyOf, limiter }) => ({
  name,
  priority,
  action: 'BLOCK',
  match: (request) => {
    const key = keyOf(request);
    return key === undefined ? false : limiter(key);
  },
});
