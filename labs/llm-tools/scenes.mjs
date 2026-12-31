// 모델이 낸 환불 부탁. right는 실제로 나가야 할 환불의 수다.
const ask = (callId, item) => ({ callId, orderId: '20261228-000101', item });
export const CASES = [
  { name: '서버가 같은 답을 두 번 처리', calls: [ask('c1', '가방'), ask('c1', '가방')], right: 1 },
  { name: '시간 초과 뒤 모델이 다시 부탁', calls: [ask('c1', '가방'), ask('c2', '가방')], right: 1 },
  { name: '손님이 한 번 더 말함', calls: [ask('c1', '가방'), ask('c3', '가방')], right: 1 },
  { name: '다른 상품도 환불', calls: [ask('c1', '가방'), ask('c4', '우산')], right: 2 },
];

export const KEYS = {
  '막지 않음': null,
  '부탁의 번호': (call) => call.callId,
  '주문 번호': (call) => call.orderId,
  '주문과 상품': (call) => `${call.orderId}:${call.item}`,
};

export function refunds(calls, key) {
  return key ? new Set(calls.map(key)).size : calls.length;
}

// 표 1. 무엇을 보고 막느냐에 따라 나간 환불의 수.
export function T1() {
  return CASES.map(({ name, calls, right }) => [name, `${right}번`, ...Object.values(KEYS).map((key) => `${refunds(calls, key)}번`)]);
}
