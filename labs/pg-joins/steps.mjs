// 여러 줄의 실행 계획을 단계마다의 숫자로 바꾼다. 들여쓰기가 깊은 단계가 먼저 실행되는 아랫단계다.
const number = (text, pattern) => Number(text.match(pattern)?.[1] ?? 0);

const toStep = (block) => ({
  depth: block.search(/\S/),
  name: block.match(/([A-Z][A-Za-z -]*?)(?: using \w+)?(?: on \w+(?: \w+)?)?\s+\(cost/)[1],
  on: block.match(/ on (\w+)(?: \w+)?\s+\(cost/)?.[1] ?? null,
  cost: number(block, /cost=[\d.]+\.\.([\d.]+)/),
  expected: number(block, /cost=\S+ rows=(\d+)/),
  width: number(block, /width=(\d+)/),
  actual: number(block, /actual rows=([\d.]+)/),
  loops: number(block, /loops=(\d+)/),
  accesses: number(block, /shared hit=(\d+)/) + number(block, /shared(?: hit=\d+)? read=(\d+)/),
  fetched: number(block, /shared(?: hit=\d+)? read=(\d+)/),
  tempWritten: number(block, /temp (?:read=\d+ )?written=(\d+)/),
  batches: number(block, /Batches: (\d+)/),
  plannedBatches: number(block, /Batches: \d+ \(originally (\d+)\)/),
  memoryKB: number(block, /Memory(?: Usage)?: (\d+)kB/),
  diskKB: number(block, /Disk(?: Usage)?: (\d+)kB/),
  sort: block.match(/Sort Method: (.+?)  /)?.[1] ?? null,
});

export const readSteps = (plan) => plan.split('\nPlanning')[0].split(/\n(?=\s*->  )/).map(toStep);

// 묶음이 n개면 첫 묶음만 메모리에서 끝나고 나머지는 양쪽 모두 임시 파일에 적는다.
export const spilledShare = (batches) => (batches - 1) / batches;
