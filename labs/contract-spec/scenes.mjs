// 명세와 다른 답 여섯 가지, 명세를 바꾼 다섯 가지. 원고의 코드와 따로 만든 판정이다.
export const SPEC = {
  type: 'object',
  required: ['id', 'amount', 'status', 'coupon'],
  properties: {
    id: { type: 'string' },
    amount: { type: 'integer' },
    status: { type: 'string', enum: ['paid', 'shipped'] },
    coupon: { type: 'string' },
    memo: { type: 'string' },
  },
};
export const GOOD = { id: 'o_1', amount: 10000, status: 'paid', coupon: 'NEW10' };
const without = (value, key) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

export const ANSWERS = [
  ['금액이 글자로 옴', { ...GOOD, amount: '10000' }, 'body.amount: string'],
  ['쿠폰이 비어서 옴', { ...GOOD, coupon: null }, 'body.coupon: null'],
  ['적히지 않은 상태', { ...GOOD, status: 'held' }, 'body.status: 모르는 값'],
  ['쿠폰 칸이 빠짐', without(GOOD, 'coupon'), 'body.coupon: 없음'],
  ['적히지 않은 칸', { ...GOOD, buyerPhone: '010' }, 'body.buyerPhone: 안 적힘'],
  ['배송비가 더해진 금액', { ...GOOD, amount: 13000 }, null],
];

const patch = (key, value) => ({ ...SPEC, properties: { ...SPEC.properties, [key]: value } });
export const CHANGES = [
  ['칸을 더함', patch('gift', { type: 'boolean' }), []],
  ['칸을 뺌', { ...SPEC, properties: without(SPEC.properties, 'memo') }, ['memo: 사라짐']],
  ['비어도 되게 함', patch('coupon', { type: ['string', 'null'] }), ['coupon: null 늘어남']],
  ['상태를 하나 더함', patch('status', { type: 'string', enum: ['paid', 'shipped', 'held'] }), ['status: held 늘어남']],
  ['금액의 뜻만 바꿈', patch('amount', { type: 'integer', description: '배송비를 더한 금액' }), []],
];

// 흔히 쓰는 시험: 번호가 왔는지만 본다.
export const quickTest = (body) => typeof body.id === 'string';

export const T1 = () => ANSWERS.map(([name, body, found]) => [name, quickTest(body) ? '통과' : '실패', found ?? '통과']);
export const T2 = () => CHANGES.map(([name, , found]) => [name, found.join(', ') || '없음']);
