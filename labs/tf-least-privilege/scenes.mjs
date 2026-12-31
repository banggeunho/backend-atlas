// 권한을 좁힌 방법마다 할 수 있는 일을 센다. 판단은 10장의 계산을 쓰고, 권한 한도의 조건만 더한다. AWS가 준 답이 아니다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { decide } from '../tf-policy/scenes.mjs';

const book = openChapter('infra-code/12-least-privilege');
const actionsIn = (title) => [...book.codeOf(title).matchAll(/"((?:sqs|iam):[A-Za-z]+)",/g)].map(([, action]) => action);
const READS = actionsIn('주문 서버가 큐를 읽는 권한');
const MAKES = actionsIn('한도를 붙일 때만 역할을 만들게 하기');
const queue = (name) => `arn:aws:sqs:ap-northeast-2:123456789012:${name}`;
const role = (name) => `arn:aws:iam::123456789012:role/${name}`;
const lines = (effect, actions, resource, extra = {}) => actions.map((action) => ({ effect, action, resource, ...extra }));
const mark = (yes) => (yes ? '됨' : '거부');
const allowed = (own, action, resource) => decide({ own, sameAccount: true }, { action, resource }) === '허용';

const NARROW = [
  ['모든 일, 모든 큐', ['sqs:*'], '*'],
  ['읽는 일만, 모든 큐', READS, '*'],
  ['모든 일, 주문 큐만', ['sqs:*'], queue('orders')],
  ['읽는 일만, orders로 시작하는 큐', READS, queue('orders*')],
  ['읽는 일만, 주문 큐만', READS, queue('orders')],
];
export const T1 = () => NARROW.map(([name, actions, resource]) => {
  const own = lines('Allow', actions, resource);
  const reads = (target) => mark(READS.every((action) => allowed(own, action, queue(target))));
  return [name, reads('orders'), mark(allowed(own, 'sqs:DeleteQueue', queue('orders'))), reads('refund'), reads('orders-old')];
});

const APP = role('app-*');
const LOOSEN = ['iam:DeleteRolePermissionsBoundary', 'iam:PutRolePermissionsBoundary'];
const GRANTS = [
  ['IAM의 모든 일', lines('Allow', ['iam:*'], '*')],
  ['app- 역할을 만들고 고치기, 떼기도 허용', lines('Allow', [...MAKES, ...LOOSEN], APP)],
  ['한도를 붙여야 만들기, 떼기도 허용', [...lines('Allow', MAKES, APP, { bounded: true }), ...lines('Allow', LOOSEN, APP)]],
  ['한도를 붙여야, 떼기는 거부', [...lines('Allow', MAKES, APP, { bounded: true }), ...lines('Deny', LOOSEN, '*')]],
];
// bounded인 줄은 요청에 한도가 붙었을 때만 맞는다
const can = (grant, action, resource, bounded) => allowed(grant.filter((line) => bounded || !line.bounded), action, resource);
const every = (grant, resource, bounded) => MAKES.every((action) => can(grant, action, resource, bounded));
export const T2 = () => GRANTS.map(([name, grant]) => {
  const free = every(grant, role('app-orders'), false);
  const makesAdmin = free ? '됨' : every(grant, role('app-orders'), true) ? '한도 안에 갇힘' : '거부';
  return [name, mark(every(grant, role('app-orders'), true)), makesAdmin, mark(can(grant, LOOSEN[0], role('app-orders'), true)), mark(every(grant, role('payroll-admin'), true))];
});
// 떼는 일을 아무 데도 허용하지 않았을 때
export const unopened = () => can(lines('Allow', MAKES, APP, { bounded: true }), LOOSEN[0], role('app-orders'), true);
