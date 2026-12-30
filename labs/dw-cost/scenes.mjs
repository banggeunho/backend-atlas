// 정한 대시보드가 한 달에 읽는 양과, 두 요금제의 금액을 계산한다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/09-cost');
const TIB = 2 ** 40;
// 주문 3억 건이 고르게 쌓인 한 해에서 30일 치의 날짜, 판매자, 금액. 열마다 8바이트
const MONTH = Math.round((300_000_000 / 365) * 30) * 24;
const DAY = Math.round(300_000_000 / 365) * 24;
const BOARD = { tiles: 8, people: 20, perHour: 12, hours: 9, days: 22 };
const SUMMARY = 300 * 30 * 24; // 판매자 300명의 30일
const all = BOARD.tiles * BOARD.people * BOARD.perHour * BOARD.hours * BOARD.days;
const firstOnly = BOARD.tiles * BOARD.people * BOARD.days; // 캐시는 사람마다 따로다
const tib = (bytes) => `${(bytes / TIB).toFixed(bytes / TIB < 1 ? 2 : 1)}TiB`;
const usd = (value) => `${value.toFixed(value < 10 ? 1 : 0)}달러`;
const n = (value) => value.toLocaleString('en-US');

export const T1 = async () => {
  const { billed } = await book.evaluate('횟수와 크기로 한 달 셈하기', {}, ['billed']);
  const build = billed(BOARD.days, DAY);
  const row = (label, times, bytes, extra = 0) => {
    const total = billed(times, bytes) + extra;
    return [label, n(times), tib(total), usd((total / TIB) * 6.25)];
  };
  return [
    row('그대로', all, MONTH),
    row('캐시가 들음', firstOnly, MONTH),
    row('하루 요약 표를 읽음', all, SUMMARY, build),
    row('요약 표와 캐시', firstOnly, SUMMARY, build),
  ];
};

export const T2 = async () => {
  const { plans } = await book.evaluate('두 요금제 견주기', {}, ['plans']);
  const row = (label, tibRead, slotHours) => {
    const got = plans({ tib: tibRead, slotHours, busy: 1 });
    const half = plans({ tib: tibRead, slotHours, busy: 0.5 });
    return [label, usd(got.byRead), usd(got.bySlot), usd(half.bySlot)];
  };
  return [row('많이 읽고 간단한 합 (200TiB, 5,000)', 200, 5000), row('적게 읽고 무거운 조인 (5TiB, 4,000)', 5, 4000), row('비슷한 중간 (40TiB, 4,000)', 40, 4000)];
};
