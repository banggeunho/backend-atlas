// 플래너가 등호 조건 하나의 행 수를 어림하는 식(selfuncs.c의 var_eq_const)
export const estimateEqual = ({ rows, common, distinct }, value) => {
  if (common.has(value)) return Math.round(rows * common.get(value));
  const rest = 1 - [...common.values()].reduce((a, b) => a + b, 0);
  const share = rest / Math.max(distinct - common.size, 1);
  return Math.round(rows * Math.min(share, ...common.values()));
};

// 확장 통계가 없으면 두 조건이 서로 무관하다고 보고 비율을 곱한다.
export const independent = (rows, ...shares) => Math.round(shares.reduce((a, b) => a * b, rows));

export const analyzeThreshold = (rows) => 50 + 0.1 * rows;

// 계획의 줄마다 단계 이름, 예상 행, 실제 행, 되풀이한 횟수를 읽는다.
export const steps = (plan) =>
  [...plan.matchAll(/^\s*(?:->\s+)?([A-Z][A-Za-z ]+?)(?: using \w+)?(?: on (\w+)(?: \w+)?)?\s+\(cost=\S+ rows=(\d+) width=\d+\) \(actual rows=([\d.]+) loops=(\d+)\)/gm)]
    .map(([, name, on, expected, actual, loops]) => ({ name, on, expected: Number(expected), actual: Number(actual), loops: Number(loops) }));
