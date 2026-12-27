import { setTimeout as pause } from 'node:timers/promises';

// DB 커서로 주문을 1,000건씩 읽는 것을 흉내 낸다. 묶음마다 2ms를 기다린다.
const BATCH = 1_000;
const WAIT_MS = 2;
const NAMES = ['김하늘', '이도윤', '박서연', '최지호'];
const ITEMS = ['면 반소매 티셔츠 네이비', '방수 등산화 260', '원목 책상 1200', '무선 청소기 화이트'];

export const createOrder = (id) => ({
  id,
  orderedAt: `2026-0${(id % 9) + 1}-15 10:${String(id % 60).padStart(2, '0')}:00`,
  buyer: `${NAMES[id % 4]}${id % 9_973}`,
  item: `${ITEMS[id % 4]} ${id % 7_919}`,
  quantity: (id % 5) + 1,
  price: 1_000 * ((id % 90) + 10),
  address: `서울시 중구 가상로 ${id % 9_001}번길 ${id % 97}, ${id % 30}층 ${id}호`,
  phone: `010-0000-${String(id % 10_000).padStart(4, '0')}`,
  courier: `가상택배 ${1_000_000_000 + id}`,
  memo: `부재 시 문 앞에 놓아 주세요 (${id})`,
});

const range = (start, size) => Array.from({ length: size }, (_, i) => createOrder(start + i));

// watch에는 읽은 건수와 아직 닫지 않은 커서의 수를 남긴다.
export const createWatch = () => ({ rowsRead: 0, openCursors: 0 });

export async function* readOrders(total, watch = createWatch(), { waitMs = WAIT_MS, failAt = Infinity, signal } = {}) {
  watch.openCursors += 1;
  try {
    for (let start = 1; start <= total; start += BATCH) {
      // 진짜 커서처럼, 이미 보낸 조회는 멈추지 못하고 다음 조회 앞에서만 취소를 본다.
      signal?.throwIfAborted();
      await pause(waitMs);
      if (start > failAt) throw new Error('DB 연결이 끊김');
      const rows = range(start, Math.min(BATCH, total - start + 1));
      watch.rowsRead += rows.length;
      yield rows;
    }
  } finally {
    watch.openCursors -= 1;
  }
}
