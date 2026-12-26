import { createRateLimiter, rateRule } from './engine.mjs';

export const XSS_LABEL = 'awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body';
export const SIZE_LABEL = 'awswaf:managed:aws:core-rule-set:SizeRestrictions_Body';

// 관리형 XSS 규칙의 대역이다. 태그 이름 두 개만 보며 실제 탐지 방식과 다르다.
const xssBody = (action) => ({
  name: 'xss-body',
  priority: 10,
  action,
  labels: [XSS_LABEL],
  match: (request) => /<(script|iframe)\b/i.test(request.body),
});

const isReview = (request) => request.path === '/api/reviews';

// 재차단 규칙: 레이블이 붙은 요청을 리뷰 경로가 아니면 다시 막는다.
const outsideReviews = ({ name, label, action, priority }) => ({
  name,
  priority,
  action,
  match: (request, labels) => labels.has(label) && !isReview(request),
});

const xssOutsideReviews = (action, priority = 20) =>
  outsideReviews({ name: 'xss-outside-reviews', label: XSS_LABEL, action, priority });

export const RULESETS = [
  { name: '1 BLOCK', rules: [xssBody('BLOCK')] },
  { name: '2 COUNT', rules: [xssBody('COUNT')] },
  { name: '3 재차단 COUNT', rules: [xssBody('COUNT'), xssOutsideReviews('COUNT')] },
  { name: '4 재차단 BLOCK', rules: [xssBody('COUNT'), xssOutsideReviews('BLOCK')] },
  { name: '5 순서 바꿈', rules: [xssBody('COUNT'), xssOutsideReviews('BLOCK', 5)] },
];

export const IP_KEYS = [
  { name: '접속 IP', keyOf: (request) => request.sourceIp },
  { name: '전달된 IP', keyOf: (request) => request.headers['x-viewer-ip'] },
];

export const ipRules = (keyOf, now) => [
  rateRule({ name: 'rate-per-ip', priority: 10, keyOf, limiter: createRateLimiter({ limit: 10, windowMs: 60_000, now }) }),
];

const KB = 1024;

// SizeRestrictions_BODY 대역: 전체 크기를 보고 8KB를 넘으면 맞는다.
const sizeOver8K = (action) => ({
  name: 'size-restrictions-body',
  priority: 10,
  action,
  labels: [SIZE_LABEL],
  match: (request) => request.bodyBytes > 8 * KB,
});

// 검사 한도를 넘은 본문을 막는 규칙(크기 초과 처리 MATCH + BLOCK).
const overLimit = (limit) => ({
  name: 'body-over-limit',
  priority: 5,
  action: 'BLOCK',
  match: (request) => request.bodyBytes > limit,
});

export const BODY_LIMIT = 16 * KB;
const sizeOutsideReviews = outsideReviews({
  name: 'size-outside-reviews',
  label: SIZE_LABEL,
  action: 'BLOCK',
  priority: 21,
});

// 태그를 찾았는지 상태 코드로 드러나도록 이 실험에서는 XSS 규칙을 BLOCK으로 둔다.
const bodyRules = (sizeAction, ...extra) => [sizeOver8K(sizeAction), xssBody('BLOCK'), ...extra];

export const BODY_RULESETS = [
  { name: '1 크기 규칙 BLOCK', rules: bodyRules('BLOCK') },
  { name: '2 크기 규칙 COUNT', rules: bodyRules('COUNT') },
  { name: '3 리뷰 밖 재차단', rules: bodyRules('COUNT', sizeOutsideReviews) },
  { name: '4 한도 초과도 차단', rules: bodyRules('COUNT', sizeOutsideReviews, overLimit(BODY_LIMIT)) },
];
