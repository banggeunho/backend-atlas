import { get } from 'node:http';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';

const TICK_MS = 50;

// 1초에 bytesPerSecond만큼만 읽는다. maxMs가 지나면 연결을 끊고 떠난다.
export const receive = async (url, { bytesPerSecond = Infinity, maxMs = 50_000, onProgress = () => {} } = {}) => {
  const startedAt = performance.now();
  const elapsed = () => performance.now() - startedAt;
  const result = { bytes: 0, end: 'left' };
  const request = get(url, { agent: false });
  const [response] = await once(request, 'response');
  response.on('end', () => (result.end = 'complete'));
  response.on('error', (error) => (result.end = error.code));

  const take = (budget) => {
    const chunk = response.read(Math.min(budget, response.readableLength) || undefined);
    if (!chunk) return 0;
    result.bytes += chunk.length;
    return chunk.length;
  };
  const takeUpTo = (allowed) => {
    while (result.bytes < allowed && take(allowed - result.bytes));
  };
  if (bytesPerSecond === Infinity) response.on('data', (chunk) => (result.bytes += chunk.length));

  while (result.end === 'left' && elapsed() < maxMs) {
    if (bytesPerSecond !== Infinity) takeUpTo((elapsed() / 1000) * bytesPerSecond);
    onProgress(result.bytes, elapsed());
    await pause(TICK_MS);
  }
  request.destroy();
  return { ...result, ms: Math.round(elapsed()) };
};
