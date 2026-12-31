// 실행 계획의 글에서 숫자를 읽는다.
const number = (text, pattern) => Number(text.match(pattern)?.[1] ?? 0);

export const readPlan = (plan) => {
  const scan = plan.slice(plan.search(/(Seq|Index|Bitmap)[A-Za-z ]* Scan/));
  return {
    scan: scan.match(/^[A-Za-z ]+?Scan(?: Backward)?/)?.[0],
    buffers: number(plan, /Buffers: shared hit=(\d+)/) + number(plan, /Buffers: shared(?: hit=\d+)? read=(\d+)/),
    scanned: number(scan, /rows=([\d.]+)/),
    removed: number(scan, /Rows Removed by Filter: (\d+)/),
    searches: number(scan, /Index Searches: (\d+)/),
    sort: plan.match(/Sort Method: (.+)/)?.[1] ?? null,
  };
};
