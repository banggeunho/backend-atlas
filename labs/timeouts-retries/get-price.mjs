import { setTimeout as sleep } from 'node:timers/promises';

const MAX_ATTEMPTS = 2;
const ATTEMPT_MS = 600;
const MIN_MS = 50;
const JITTER_MS = 100;
const RETRY_STATUS = new Set([502, 503, 504]);
const RETRY_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
]);

class HttpError extends Error {
  constructor(status, retryAfter) {
    super(`HTTP ${status}`);
    this.status = status;
    this.retryAfterMs = toDelayMs(retryAfter);
  }
}

// Retry-After는 초 단위 정수이거나 HTTP 날짜다.
const toDelayMs = (value) => {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, Date.parse(value) - Date.now()) || 0;
};

const canRetry = (error) =>
  RETRY_STATUS.has(error.status) || error.name === 'TimeoutError' || RETRY_CODES.has(error.cause?.code);

const waitMs = (error) => (error.retryAfterMs ?? 0) + Math.random() * JITTER_MS;

const request = async (url, ms) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (res.ok) return res.json();
  await res.body?.cancel();
  throw new HttpError(res.status, res.headers.get('retry-after'));
};

const attempt = (url, ms) => request(url, ms).then((price) => ({ price }), (error) => ({ error }));

// 가격 조회(GET) 전용이다. 두 번 실행하면 안 되는 요청에는 쓰지 않는다.
export const getPrice = async (url, deadline, n = 1) => {
  const left = deadline - Date.now();
  if (left < MIN_MS) throw new Error('deadline exceeded');

  const { price, error } = await attempt(url, Math.min(ATTEMPT_MS, left));
  if (!error) return price;
  if (n === MAX_ATTEMPTS || !canRetry(error)) throw error;

  const wait = waitMs(error);
  if (Date.now() + wait + MIN_MS > deadline) throw error;
  await sleep(wait);
  return getPrice(url, deadline, n + 1);
};
