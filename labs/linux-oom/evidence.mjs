// 커널이 이 컨테이너에 남긴 값을 읽는다.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';

export const MIB = 1024 * 1024;
const PAGE = Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }));
const read = (name) => readFileSync(`/sys/fs/cgroup/${name}`, 'utf8');

/** '이름 값'이 줄마다 있는 파일. */
export const parseFlat = (text) =>
  Object.fromEntries(text.trim().split('\n').map((line) => line.split(' ')).map(([name, value]) => [name, Number(value)]));

/** io.stat의 모든 디스크에서 읽은 바이트를 더한다. */
export const parseReadBytes = (text) =>
  [...text.matchAll(/\brbytes=(\d+)/g)].reduce((sum, [, bytes]) => sum + Number(bytes), 0);

export const events = () => parseFlat(read('memory.events'));

export const memory = () => {
  const stat = parseFlat(read('memory.stat'));
  return {
    current: Number(read('memory.current')),
    anon: stat.anon,
    shmem: stat.shmem,
    fileCache: stat.file - stat.shmem, // file에는 tmpfs와 공유 메모리도 들어 있다
    kernel: stat.kernel,
  };
};

export const disk = () => ({
  readBytes: parseReadBytes(read('io.stat')),
  refaultBytes: parseFlat(read('memory.stat')).workingset_refault_file * PAGE,
});

/**
 * 한도와 상관없이 가상 머신이 캐시를 비워 갔는지 살핀다. 그런 회차는 버리고 다시 잰다.
 * 한도에 닿아 커널이 비운 것은 pgsteal_direct로 따로 세므로 여기에 잡히지 않는다.
 */
export const watchOutsideReclaim = () => {
  const taken = () => parseFlat(read('memory.stat')).pgsteal_proactive ?? 0;
  const before = taken();
  return () => {
    if (taken() !== before) console.error('바깥에서 캐시를 비워 갔습니다. 다시 재세요');
  };
};

/** 멈춘 자식을 끝없이 기다리지 않는다. 소식이 올 때마다 heard를 부르고, 끝나면 stop을 부른다. */
export const watchSilence = (onSilent, ms = 30_000) => {
  let timer;
  const stop = () => clearTimeout(timer);
  const heard = () => {
    stop();
    timer = setTimeout(onSilent, ms);
  };
  heard();
  return { heard, stop };
};

/** 컨테이너의 첫 프로세스는 신호를 직접 받아야 끝난다. 끝나면 컨테이너도 함께 정리된다. */
export const stopOnSignal = () =>
  ['SIGINT', 'SIGTERM'].forEach((name) => process.once(name, () => process.exit(128 + constants.signals[name])));

export const difference = (before, after) =>
  Object.fromEntries(Object.keys(after).map((name) => [name, after[name] - before[name]]));

/** 셸과 Docker처럼 시그널로 끝나면 128을 더한다. */
export const exitCode = (code, signal) => code ?? 128 + constants.signals[signal];

export const mib = (bytes) => Math.round(bytes / MIB);

/** 물려받은 보호(-1000)를 풀어, 보통 프로세스처럼 OOM killer의 후보가 된다. */
export const dropProtection = () => writeFileSync('/proc/self/oom_score_adj', '0');
