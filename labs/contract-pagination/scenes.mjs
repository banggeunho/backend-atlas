// 쪽을 넘기는 사이에 주문이 들어오거나 취소될 때, 두 방법이 빠뜨리거나 두 번 준 주문을 센다.
const PAGE = 20;
const start = () => Array.from({ length: 200 }, (_, i) => ({ id: i + 1, at: Math.floor(i / 3) }));
const newest = (list) => [...list].sort((a, b) => b.at - a.at || b.id - a.id);
const older = (one, last) => one.at < last.at || (one.at === last.at && one.id < last.id);

const byNumber = (list, { page }) => newest(list).slice(page * PAGE, (page + 1) * PAGE);
const byLast = (list, { last }) => newest(list).filter((one) => !last || older(one, last)).slice(0, PAGE);
// 같은 시각의 주문이 셋씩 있을 때, 시각만 보고 이어 가는 두 방법
const timeOnly = (list, { last }) => newest(list).filter((one) => !last || one.at < last.at).slice(0, PAGE);
const timeSame = (list, { last }) => newest(list).filter((one) => !last || one.at <= last.at).slice(0, PAGE);

export function walk(find, change) {
  let list = start();
  const first = list.map((one) => one.id);
  const seen = [];
  for (let page = 0, last = null; page < 100; page += 1) {
    const found = find(list, { page, last });
    if (!found.length || found.at(-1).id === last?.id) break;
    seen.push(...found.map((one) => one.id));
    last = found.at(-1);
    list = change(list, page);
  }
  // 처음부터 끝까지 있던 주문만 센다.
  const now = new Set(list.map((one) => one.id));
  const missed = first.filter((id) => now.has(id) && !seen.includes(id)).length;
  return [missed, seen.length - new Set(seen).size];
}
const quiet = (list) => list;
const added = (list, page) => [...list, ...[1, 2, 3].map((n) => ({ id: 1000 + page * 3 + n, at: 1000 + page }))];
// 이미 본 앞쪽의 주문 셋이 취소되어 목록에서 빠진다.
const removed = (list) => { const gone = newest(list).slice(0, 3); return list.filter((one) => !gone.includes(one)); };
const counts = (find, change) => walk(find, change).map((n) => `${n}건`);
export const T1 = () => [['그대로', quiet], ['새 주문이 쪽마다 셋', added], ['본 주문이 쪽마다 셋 빠짐', removed]]
  .map(([label, change]) => [label, counts(byNumber, change).join(', '), counts(byLast, change).join(', ')]);
// 아무것도 바뀌지 않는 목록에서 이어 가는 조건만 다르다.
export const T2 = () => [['시각이 더 앞인 것', timeOnly], ['시각이 같거나 앞인 것', timeSame], ['시각이 같으면 번호가 더 작은 것까지', byLast]]
  .map(([label, find]) => [label, ...counts(find, quiet)]);
