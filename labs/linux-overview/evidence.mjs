import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// "이름 숫자"가 줄마다 있는 파일(cpu.stat, memory.stat)을 읽는다.
export const parseFlat = (text) =>
  Object.fromEntries(text.trim().split('\n').map((line) => line.split(' ')).map(([key, value]) => [key, Number(value)]));

// "8:0 rbytes=1 wbytes=2" 꼴의 io.stat에서 장치마다 나온 값을 더한다.
export const sumIo = (text, key) =>
  [...text.matchAll(new RegExp(`\\b${key}=(\\d+)`, 'g'))].reduce((sum, [, value]) => sum + Number(value), 0);

// 모두 컨테이너가 시작된 뒤로 계속 늘기만 하는 누적 값이다.
export const toEvidence = ({ cpu, memory, io }, pageBytes) => {
  const cpuStat = parseFlat(cpu);
  return {
    cpuMs: cpuStat.usage_usec / 1_000,
    throttledMs: cpuStat.throttled_usec / 1_000,
    refaultBytes: parseFlat(memory).workingset_refault_file * pageBytes,
    readBytes: sumIo(io, 'rbytes'),
    writeCount: sumIo(io, 'wios'),
  };
};

// 페이지 크기는 커널마다 다르다(4KiB, 16KiB, 64KiB).
export const readPageBytes = () => Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }));

export const readEvidence = async (pageBytes, root = '/sys/fs/cgroup') => {
  const [cpu, memory, io] = await Promise.all(['cpu.stat', 'memory.stat', 'io.stat'].map((name) => readFile(`${root}/${name}`, 'utf8')));
  return toEvidence({ cpu, memory, io }, pageBytes);
};

export const difference = (before, after) => Object.fromEntries(Object.keys(before).map((key) => [key, after[key] - before[key]]));
