// 60만 명이 3만 개를 두고 신청한다. 누가 샀는지만 센다. 시각의 단위는 초다.
import { exponential, pickOne, seeded } from '../cap-common/random.mjs';

export const STOCK = 30_000;
// delay: 누른 뒤 서버에 닿기까지. react: 10시가 된 뒤 누르기까지
const GROUPS = [
  { name: '프로그램', people: 6_000, delay: 0.02, react: (random) => random() * 0.05 },
  { name: '빠른 회선', people: 294_000, delay: 0.03, react: (random) => 0.25 + exponential(random, 8) },
  { name: '느린 회선', people: 300_000, delay: 0.4, react: (random) => 0.25 + exponential(random, 8) },
];
const crowd = () => {
  const random = seeded(81);
  return GROUPS.flatMap(({ name, people, delay, react }) => Array.from({ length: people }, () => ({ name, at: react(random) + delay })))
    .map((one, id) => ({ ...one, id: `손님${id}` }));
};

// window초 안에 온 신청은 순서를 섞는다. 0이면 온 차례 그대로다. 늦게 온 신청은 그 뒤에 온 차례로 선다.
export const sale = (window) => {
  const random = seeded(82);
  const winners = crowd().map((one) => ({ ...one, order: one.at < window ? random() - 1 : one.at }))
    .sort((a, b) => a.order - b.order).slice(0, STOCK);
  return GROUPS.map(({ name, people }) => winners.filter((one) => one.name === name).length / people);
};

const [PEOPLE, HOARDERS, ACCOUNTS, PHONES, OLD] = [600_000, 1_000, 60, 3, 2];
// 계정을 많이 가진 1,000명. 저마다 계정 60개, 전화번호 3개, 행사를 알리기 전부터 있던 계정 2개
export const lottery = (rule) => {
  const random = seeded(83);
  const mine = { account: ACCOUNTS, phone: PHONES, old: OLD }[rule];
  const entries = [...Array.from({ length: PEOPLE }, () => -1), ...Array.from({ length: HOARDERS * mine }, (_, i) => i % HOARDERS)];
  const won = Array.from({ length: STOCK }, (_, i) => {
    const pick = i + pickOne(random, entries.length - i);
    [entries[i], entries[pick]] = [entries[pick], entries[i]];
    return entries[i];
  });
  const theirs = won.filter((one) => one >= 0).length;
  return { each: theirs / HOARDERS, other: (STOCK - theirs) / PEOPLE };
};
