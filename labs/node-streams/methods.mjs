import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { toCsv, toCsvParts } from './csv.mjs';

// 모두 읽어 문자열 하나로 만든 뒤 보낸다.
const sendAll = async (batches, response) => {
  const orders = [];
  for await (const rows of batches) orders.push(...rows);
  response.end(toCsv(orders));
};

// 조금씩 쓰지만 write()의 결과를 보지 않는다.
const sendIgnoring = async (batches, response) => {
  for await (const rows of batches) response.write(toCsv(rows));
  response.end();
};

// 내용을 Buffer로 바꿔 쓴다. 쌓이는 곳이 힙 밖으로 바뀌는지 본다.
const sendIgnoringBuffers = async (batches, response) => {
  for await (const rows of batches) response.write(Buffer.from(toCsv(rows)));
  response.end();
};

// drain을 직접 기다린다. 받는 쪽이 떠난 경우는 다루지 않는다.
const sendDraining = async (batches, response) => {
  for await (const rows of batches) {
    if (!response.write(toCsv(rows))) await once(response, 'drain');
  }
  response.end();
};

const sendPiped = (batches, response, options = {}) => pipeline(batches, toCsvParts, response, options);

export const METHODS = {
  all: sendAll,
  ignore: sendIgnoring,
  buffers: sendIgnoringBuffers,
  drain: sendDraining,
  pipeline: sendPiped,
};

async function* withFirst(first, rest) {
  if (first.done) return;
  yield first.value;
  yield* rest;
}

// 첫 묶음을 읽은 뒤에 헤더를 보낸다. 처음부터 실패하면 500으로 답할 수 있다.
// open은 취소 신호를 받아 주문을 읽는 제너레이터를 돌려준다. 첫 조회까지 제한 시간에 든다.
export const sendCsv = async (open, response, { limitMs = 300_000 } = {}) => {
  const left = new AbortController();
  // 다 보낸 뒤에도 close는 온다. 그때는 취소가 아니다.
  response.on('close', () => response.writableFinished || left.abort());
  const signal = AbortSignal.any([left.signal, AbortSignal.timeout(limitMs)]);
  const batches = open(signal);
  try {
    const first = await batches.next();
    signal.throwIfAborted();
    response.writeHead(200, { 'content-type': 'text/csv; charset=utf-8' });
    await pipeline(withFirst(first, batches), toCsvParts, response, { signal });
  } finally {
    // withFirst가 첫 값에서 멈추면 yield* 에 닿지 않아 rest가 닫히지 않는다.
    await batches.return();
  }
};

// 요청 하나를 처리한다. pipeline은 받는 쪽이 떠나도 오류를 던지므로 여기서 잡지 않으면 프로세스가 끝난다.
export const answerCsv = async (open, response, { log = console.error, ...options } = {}) => {
  try {
    await sendCsv(open, response, options);
  } catch (error) {
    log(error);
    if (!response.headersSent) response.writeHead(500).end();
  }
};
