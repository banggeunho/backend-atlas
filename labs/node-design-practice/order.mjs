import { setTimeout as pause } from 'node:timers/promises';

// 주문 하나가 메인 스레드에서 쓰는 계산. HTTP 처리까지 더해 서버가 주문마다 CPU를 4ms쯤 쓰는 횟수다.
const WORK = 550_000;
const DB_MS = 50;

const priceOrder = (id) => {
  let sum = id;
  for (let i = 0; i < WORK; i += 1) sum = (sum * 31 + i) % 1_000_003;
  return sum;
};

// DB는 정한 시간만 기다리는 것으로 흉내 낸다.
export const placeOrder = async (id) => {
  const price = priceOrder(id);
  await pause(DB_MS);
  return { id, price };
};
