// 손으로 따라가는 예: 비트 16개, 번호를 16과 13으로 나눈 나머지 두 개를 자리로 쓴다.
export const spots = (id) => [id % 16, id % 13];
export const onBits = (ids) => [...new Set(ids.flatMap(spots))].sort((a, b) => a - b);
export const maybeHas = (on, id) => spots(id).every((n) => on.includes(n));
export const clear = (on, id) => on.filter((n) => !spots(id).includes(n));
// 비트마다 어느 이벤트가 켰는지 적는다. 실제 필터에는 남지 않는 정보다.
export const ownersOf = (ids) => Array.from({ length: 16 }, (_, n) => ids.filter((id) => spots(id).includes(n)));
