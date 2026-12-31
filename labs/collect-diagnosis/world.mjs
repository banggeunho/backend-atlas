// 까닭을 아는 틀린 상품을 섞어 만들고, 찾는 방법마다 문제의 칸과 판매처를 맞히는지 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const SHIP = 3000;
const CAUSES = [['link', 0.04], ['convert', 0.12], ['send', 0.03], ['late', 0.03]];
const causeOf = (roll) => {
  let edge = 0;
  return CAUSES.find(([, share]) => { edge += share; return roll < edge; })?.[0] ?? null;
};
const lowest = (offers) => offers.reduce((low, one) => (one.price < low.price ? one : low));

const makeItem = (random, id) => {
  const base = 10_000 + pickOne(random, 400) * 100;
  const near = () => Math.round((base * (0.92 + random() * 0.16)) / 100) * 100;
  const cause = causeOf(random());
  const [ga, na] = [near(), near()];
  // 할인가를 놓치면 정가가, 다른 용량과 이으면 작은 것의 가격이 온다.
  const sale = cause === 'convert' ? Math.round((na * 0.85) / 100) * 100 : null;
  const small = Math.round((ga * 0.75) / 100) * 100;
  const gaRead = cause === 'link' ? { price: small, volume: 350 } : { price: ga, volume: 500 };
  const offers = [
    { vendor: 'ga', raw: gaRead.price + SHIP, price: gaRead.price, read: gaRead, now: gaRead.price },
    { vendor: 'na', raw: na, price: na, read: { price: sale ?? na, volume: 500 }, now: sale ?? na },
  ];
  if (cause === 'late') offers[pickOne(random, 2)].now -= 1500;
  const want = lowest(offers).price;
  const channel = cause === 'send' ? want + 1200 : want;
  const byName = cause === 'link' || random() < 0.08;
  const right = Math.min(...offers.filter(({ read }) => read.volume === 500).map(({ now }) => now));
  return { id, volume: 500, cause, offers, want, channel, byName, wrong: channel !== right };
};
export const makeWorld = (count = 2000) => {
  const random = seeded(15);
  return Array.from({ length: count }, (_, i) => makeItem(random, i + 1));
};

const answerOf = {
  link: () => ['연결', 'ga'],
  convert: () => ['변환', 'na'],
  send: () => ['전송', null],
  late: ({ offers }) => ['늦음', offers.find(({ now, read }) => now !== read.price).vendor],
};
const picked = (item) => lowest(item.offers);
// 적힌 값만 놓고, 이웃한 두 칸이 처음 다른 곳을 고른다.
const neighbours = (item) => {
  const { vendor, now, raw, price } = picked(item);
  const page = raw - price === SHIP ? now + SHIP : now;
  if (page !== raw) return ['늦음', vendor];
  if (raw !== price) return ['변환', vendor];
  if (item.want !== price) return ['고르기', null];
  return item.channel !== item.want ? ['전송', null] : null;
};
export const waysOf = (firstWrong) => [neighbours, (item) => firstWrong({ ...item, offers: [picked(item)] }), firstWrong];
export const score = (way, world) => {
  const seen = world.filter(({ wrong }) => wrong).map((item) => ({ found: way(item), answer: answerOf[item.cause](item) }));
  const right = seen.filter(({ found, answer }) => found && String(found) === String(answer)).length;
  const none = seen.filter(({ found }) => !found).length;
  return [right, seen.length - right - none, none];
};
