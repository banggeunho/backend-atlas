// 지어낸 답 20개. good은 그대로 써도 되는 값인지 사람이 매긴 것이다.
const line = (kind, urgent, orderId) => JSON.stringify({ kind, urgent, orderId });
const A = '20261228-000101';
const B = '20261227-000310';
const one = (ask, reply, good = true, stop = 'end') => ({ ask, reply, good, stop });

export const REPLIES = [
  one(`${A} 배송 어디예요`, line('배송', false, A)),
  one(`${B} 오늘 꼭 받아야 해요`, line('배송', true, B)),
  one('반품 배송비는 누가 내나요', line('규정', false, null)),
  one(`${A} 반품할게요`, line('반품', false, A)),
  one('쿠폰을 두 장 쓸 수 있나요', line('규정', false, null)),
  one('이거랑 저거 중에 뭐가 나아요', line('기타', false, null)),
  one(`${B} 지퍼가 고장 났어요`, line('반품', false, B)),
  one('해외로 배송 가능한가요', line('규정', false, null)),
  one(`${A} 언제 와요`, `네, 정리해 드리겠습니다!\n${line('배송', false, A)}`),
  one('환불받고 싶어요', `${line('반품', false, null)}\n더 필요한 것이 있으신가요?`),
  one(`${B} 환불해 주세요`, `\`\`\`json\n${line('반품', false, B)}\n\`\`\``),
  one('영수증은 어디서 받아요', `\`\`\`json\n${line('규정', false, null)}\n\`\`\``),
  one(`${A} 하나가 빠졌어요`, '{"kind":"배송","urgent":fal', false, 'length'),
  one('배송 언제 와요', `${line('배송', false, null)}\n아니, 다시 하겠습니다.\n${line('배송', true, null)}`, false),
  one(`${A} 택배 어디 있어요`, line('택배', false, A), false),
  one(`${B} 급해요 언제 와요`, line('배송', '네', B), false),
  one('비회원도 주문되나요', '{"kind":"규정","urgent":false}', false),
  one('지난주에 산 가방 어디까지 왔나요', line('배송', false, '20261221-000001'), false),
  one(`${B} 도착 안 했어요`, line('배송', false, '20261227-000301'), false),
  one('제주도도 배송되나요', line('배송', false, null), false),
];

const plain = ({ reply }) => JSON.parse(reply);
const cutOut = ({ reply }) => JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
const KINDS = ['배송', '반품', '규정', '기타'];
const shaped = (all) => {
  const value = cutOut(all);
  const right = KINDS.includes(value.kind) && typeof value.urgent === 'boolean' && (value.orderId === null || typeof value.orderId === 'string');
  if (!right) throw new Error('모양');
  return value;
};
const meant = (all) => {
  const value = shaped(all);
  if (value.orderId !== null && !(all.ask.match(/\d{8}-\d{6}/g) ?? []).includes(value.orderId)) throw new Error('없는 번호');
  return value;
};
export const WAYS = { '그대로 읽음': plain, '앞뒤 말을 떼고 읽음': cutOut, '모양까지 확인': shaped, '문의와도 견줌': meant };

const passes = (way, reply) => { try { way(reply); return true; } catch { return false; } };

// 표 1. 방법마다 통과한 답과 그 가운데 쓰면 안 되는 답.
export function T1() {
  return Object.entries(WAYS).map(([name, way]) => {
    const passed = REPLIES.filter((reply) => passes(way, reply));
    return [name, `${passed.length}개`, `${passed.filter((reply) => !reply.good).length}개`];
  });
}
