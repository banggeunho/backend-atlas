// 같은 가게를 섞어 쓴 코드와 나눠 쓴 코드로 적고, 한 가지를 바꿀 때 고칠 파일과 다시 볼 파일을 센다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/00-overview');
const of = (title, scope, names) => book.evaluate(title, scope, names).catch(() => ({}));
export const { pay, refund } = await of('저마다 셈하는 두 곳', {}, ['pay', 'refund']);
export const split = await of('한 곳에서 셈하고 적어 두기', {}, ['pay', 'refund']);

// 파일마다 불러 쓰는 파일과 알고 있는 것. limit는 무료 배송 기준, gateway는 결제사, table은 저장하는 칸이다.
const file = (uses, ...knows) => ({ uses, knows });
export const MIXED = {
  'order.controller': file(['order.service']),
  'order.service': file(['coupon.service'], 'limit', 'gateway', 'table'),
  'coupon.service': file([], 'table'),
  'refund.controller': file(['refund.service']),
  'refund.service': file(['order.service'], 'limit', 'gateway', 'table'),
  'admin.controller': file(['order.service', 'refund.service']),
  'settlement.job': file(['order.service'], 'limit', 'table'),
  'product.controller': file([], 'limit'),
};
export const DIVIDED = {
  'order.controller': file(['place-order']),
  'place-order': file(['fee', 'ports']),
  fee: file([], 'limit'),
  ports: file([]),
  'refund.controller': file(['cancel-order']),
  'cancel-order': file(['refund-rule', 'ports']),
  'refund-rule': file([]),
  'admin.controller': file(['place-order', 'cancel-order']),
  'settlement.job': file(['ports']),
  'product.controller': file(['fee']),
  'order.repository': file(['ports'], 'table'),
  'pay.client': file(['ports'], 'gateway'),
  main: file(['order.controller', 'refund.controller', 'admin.controller', 'product.controller', 'settlement.job', 'order.repository', 'pay.client']),
};
export const toEdit = (files, what) => Object.keys(files).filter((name) => files[name].knows.includes(what));
// 고친 파일을 불러 쓰는 파일을 끝까지 따라간다.
export const toReview = (files, what) => {
  const seen = new Set(toEdit(files, what));
  for (const name of seen) Object.keys(files).filter((other) => files[other].uses.includes(name)).forEach((other) => seen.add(other));
  return [...seen];
};
export const T1 = () => [['무료 배송 기준', 'limit'], ['결제사', 'gateway'], ['저장하는 칸의 이름', 'table']].map(([label, what]) => [
  label, ...[MIXED, DIVIDED].flatMap((files) => [`${toEdit(files, what).length}개`, `${toReview(files, what).length}개`]),
]);
