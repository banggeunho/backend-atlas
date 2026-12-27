// cgroup이 센 메모리를 읽는다. current와 peak에는 파일 캐시와 커널 메모리도 들어 있다.
import { readFileSync } from 'node:fs';

const MiB = 1 << 20;
const toMiB = (bytes) => Math.round(Number(bytes) / MiB);
const pick = (text, key) => new RegExp(`^${key} (\\d+)`, 'm').exec(text)?.[1] ?? 0;

export const readMemory = (read = (name) => readFileSync(`/sys/fs/cgroup/${name}`, 'utf8')) => {
  const stat = read('memory.stat');
  return {
    currentMiB: toMiB(read('memory.current')),
    peakMiB: toMiB(read('memory.peak')),
    anonMiB: toMiB(pick(stat, 'anon')),
    fileMiB: toMiB(pick(stat, 'file')),
    kernelMiB: toMiB(pick(stat, 'kernel')),
    oomKill: Number(pick(read('memory.events'), 'oom_kill')),
  };
};
