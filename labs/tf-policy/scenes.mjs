// 원고의 판단 순서로 요청을 판단한다. 공식 문서를 옮긴 계산이며 AWS가 준 답이 아니다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('infra-code/10-policy');
const { like, says } = await book.evaluate('정책의 줄 하나가 요청에 맞는지', {}, ['like', 'says']);
const { decide } = await book.evaluate('정책 여럿을 모아 판단하기', { says }, ['decide']);
export { decide, like };

const QUEUE = 'arn:aws:sqs:ap-northeast-2:123456789012:orders';
const SEND = { action: 'sqs:SendMessage', resource: QUEUE };
const line = (effect, action = 'sqs:SendMessage', resource = QUEUE) => ({ effect, action, resource });
const YES = [line('Allow')];
const NO = [line('Deny')];
const ALL = [line('Allow', '*', '*')];
const OTHER = [line('Allow', 's3:*', '*')];

const CASES = [
  ['아무것도 적지 않음', { own: [] }],
  ['역할만 허용', { own: YES }],
  ['큐만 이 역할을 허용', { own: [], target: YES }],
  ['역할은 허용, 큐는 거부', { own: YES, target: NO }],
  ['역할은 관리자, 큐는 거부', { own: ALL, target: NO }],
  ['역할은 허용, 한도에는 S3만', { own: YES, limit: OTHER }],
  ['역할은 허용, 조직은 S3만 엶', { own: YES, org: OTHER }],
  ['조직만 모두 허용', { own: [], org: ALL }],
  ['다른 계정의 큐, 역할만 허용', { own: YES, sameAccount: false }],
  ['다른 계정의 큐, 양쪽이 허용', { own: YES, target: YES, sameAccount: false }],
];
export const T1 = () => CASES.map(([name, rules]) => [name, decide({ sameAccount: true, ...rules }, SEND)]);

const BUCKET = 'arn:aws:s3:::shop-orders';
const TARGETS = [
  ['shop-orders', [BUCKET]],
  ['shop-orders/*', [`${BUCKET}/*`]],
  ['shop-orders와 shop-orders/*', [BUCKET, `${BUCKET}/*`]],
  ['shop-orders*', [`${BUCKET}*`]],
];
export const T2 = () => TARGETS.map(([name, resources]) => {
  const own = resources.flatMap((resource) => ['s3:ListBucket', 's3:GetObject'].map((action) => line('Allow', action, resource)));
  const can = (action, resource) => (decide({ own, sameAccount: true }, { action, resource }) === '허용' ? '됨' : '안 됨');
  return [name, can('s3:ListBucket', BUCKET), can('s3:GetObject', `${BUCKET}/2026/a.csv`), can('s3:GetObject', `${BUCKET}-backup/a.csv`)];
});
