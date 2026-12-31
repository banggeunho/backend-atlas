// 가격이 바뀌면 상품 화면에 알린다(server-sent events).
import { EventEmitter } from 'node:events';

export const prices = new EventEmitter();
prices.setMaxListeners(0);

const start = (response) => response.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders();

const createSend = (item, response) =>
  function sendPrice(change) {
    if (change.id === item.id) response.write(`data: ${change.price}\n\n`);
  };

export const watchForever = (item, response) => {
  start(response);
  prices.on('change', createSend(item, response));
};

export const watchUntilClose = (item, response) => {
  // 이미 끊긴 응답의 close는 다시 오지 않는다
  if (response.destroyed) return;
  const send = createSend(item, response);
  prices.on('change', send);
  response.once('close', () => prices.off('change', send));
  start(response);
};
