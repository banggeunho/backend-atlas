import { execFileSync } from 'node:child_process';

const MIB = 1024 * 1024;
const TIMEOUT_MS = 20_000;

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });

export const parseMaxHeap = (flags) => {
  const found = /\bMaxHeapSize\s*=\s*(\d+)/.exec(flags);
  if (!found) throw new Error('MaxHeapSize를 찾지 못함');
  return Number(found[1]) / MIB;
};

export const javaHeap = (...options) => parseMaxHeap(run('java', [...options, '-XX:+PrintFlagsFinal', '-version']));

const NODE_VIEW = `JSON.stringify({
  heap: require('node:v8').getHeapStatistics().heap_size_limit,
  constrained: process.constrainedMemory(),
  total: require('node:os').totalmem() })`;

export const nodeView = (...options) => JSON.parse(run(process.execPath, [...options, '-p', NODE_VIEW]));

// 덮은 파일이 보이지 않으면 hidden도 visible과 같은 값을 내므로, 비교가 성립했는지 확인한다.
export const checkHidden = (limit, heapMib) => {
  if (limit !== 'max') throw new Error(`한도가 가려지지 않음: memory.max가 ${limit}`);
  if (heapMib <= 1024) throw new Error(`힙이 한도보다 크지 않음: ${heapMib}MiB`);
};

export const measure = () => {
  const plain = nodeView();
  return {
    'Java 기본값': javaHeap(),
    'Java MaxRAMPercentage=50': javaHeap('-XX:MaxRAMPercentage=50'),
    'Java -Xmx512m': javaHeap('-Xmx512m'),
    'Node.js 기본값': plain.heap / MIB,
    'Node.js max-old-space-size=512': nodeView('--max-old-space-size=512').heap / MIB,
    '서버 메모리': plain.total / MIB,
    constrainedMemory: plain.constrained,
  };
};
