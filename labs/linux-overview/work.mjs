import { pbkdf2Sync } from 'node:crypto';
import { open } from 'node:fs/promises';

const CHUNK = 1024 * 1024;

// 정한 만큼 CPU 시간을 쓸 때까지 계산한다. 반복 횟수로 정하면 CPU가 쉬다가 느린 속도로
// 다시 시작할 때 같은 일에 드는 CPU 시간까지 달라져, 한도에 막힌 시간만 비교할 수 없다.
export const calculate = (cpuMs, usedCpu = () => process.cpuUsage()) => {
  const spentMs = (usage) => (usage.user + usage.system) / 1_000;
  const startedAt = spentMs(usedCpu());
  let spent = 0;
  while (spent < cpuMs) {
    pbkdf2Sync('order', 'coupon', 1_000, 32, 'sha256');
    spent = spentMs(usedCpu()) - startedAt;
  }
  return spent;
};

const withFile = async (path, flags, use) => {
  const file = await open(path, flags);
  try {
    return await use(file);
  } finally {
    await file.close();
  }
};

// 한 번의 쓰기가 일부만 받아들여질 수 있어 남은 부분을 이어 쓴다.
export const writeAll = async (file, buffer) => {
  let written = 0;
  while (written < buffer.length) {
    const { bytesWritten } = await file.write(buffer, written, buffer.length - written);
    if (bytesWritten === 0) throw new Error('파일에 더 쓰지 못함');
    written += bytesWritten;
  }
};

export const createFile = (path, megabytes) =>
  withFile(path, 'w', async (file) => {
    const chunk = Buffer.alloc(CHUNK, 'item');
    for (let i = 0; i < megabytes; i += 1) await writeAll(file, chunk);
    await file.sync();
  });

// 버퍼 하나를 다시 쓰므로 프로세스의 메모리는 늘지 않는다. 읽은 내용은 커널의 페이지 캐시에 남는다.
export const readAll = (path) =>
  withFile(path, 'r', async (file) => {
    const buffer = Buffer.allocUnsafe(CHUNK);
    let total = 0;
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, CHUNK);
      if (bytesRead === 0) return total;
      total += bytesRead;
    }
  });

// 한 건을 쓸 때마다 저장 장치에 기록됐다는 답을 기다린다.
export const saveEach = (path, count) =>
  withFile(path, 'a', async (file) => {
    const record = Buffer.alloc(4096, 'order');
    for (let i = 0; i < count; i += 1) {
      await writeAll(file, record);
      await file.sync();
    }
    return count;
  });

export const waitFor = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`결제 API가 ${response.status}로 답함`);
  return (await response.text()).length;
};
