import { execFileSync } from 'node:child_process';
import { randomFillSync } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, renameSync, statSync, writeSync } from 'node:fs';
import { MIB } from './evidence.mjs';

export const DATA = '/data/images.bin';
export const DATA_MIB = 320;

/** 이 파일의 캐시만 버리게 한다. 남아 있으면 앞서 읽은 컨테이너의 사용량으로 세어 실험이 달라진다. */
export const forget = (path) =>
  execFileSync('dd', [`if=${path}`, 'iflag=nocache', 'count=0'], { stdio: 'ignore' });

/** 다 쓴 뒤에 이름을 바꿔, 도중에 끊긴 파일을 쓰지 않게 한다. */
const make = (path, size) => {
  const file = openSync(`${path}.tmp`, 'w');
  const chunk = Buffer.alloc(MIB);
  for (let i = 0; i < size; i += 1) writeSync(file, randomFillSync(chunk));
  fsyncSync(file); // 디스크에 쓰지 않은 페이지는 버릴 수 없다
  closeSync(file);
  renameSync(`${path}.tmp`, path);
};

export const prepare = (path = DATA, size = DATA_MIB) => {
  if (!existsSync(path) || statSync(path).size !== size * MIB) make(path, size);
  forget(path);
  return path;
};
