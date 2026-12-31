// 고치는 요청의 네 모양이 저장된 값을 어떻게 바꾸는지, 새 값이 왔을 때 옛 코드가 어떻게 되는지 센다.
const SAVED = { name: '김민수', memo: '문 앞에', phone: '010-1' };
const show = (value) => (value === undefined ? '없음' : value === null ? '비움' : value === '' ? '빈 글자' : `${value}`);

// 자주 보는 세 가지 고치기
export const WAYS = {
  replace: (body) => ({ name: body.name ?? null, memo: body.memo ?? null, phone: body.phone ?? null }),
  truthy: (body) => ({ ...SAVED, ...Object.fromEntries(Object.entries(body).filter(([, value]) => value)) }),
  merge: (body) => ({ ...SAVED, ...body }),
};
export const T1 = () => [['메모 칸이 없음', '{"name":"김영희"}'], ['메모가 null', '{"name":"김영희","memo":null}'], ['메모가 빈 글자', '{"name":"김영희","memo":""}']]
  .map(([label, text]) => [label, ...['replace', 'truthy', 'merge'].map((way) => show(WAYS[way](JSON.parse(text)).memo))]);

// JSON으로 한 번 적었다가 읽으면 사라지거나 바뀌는 값
const VALUES = [['undefined', undefined], ['NaN', NaN], ['Date', new Date('2026-12-30T00:00:00Z')], ['Map', new Map([['a', 1]])], ['-0', -0]];
const told = (value) => (typeof value === 'string' ? `"${value}"` : Object.is(value, -0) ? '-0' : typeof value === 'object' && value ? JSON.stringify(value) : String(value));
export const T2 = () => VALUES.map(([label, value]) => {
  const back = JSON.parse(JSON.stringify({ v: value }));
  return [label, 'v' in back ? told(back.v) : '칸이 사라짐'];
});
