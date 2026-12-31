// 하루의 로그인을 만드는 계산 모형. 손님 10만 명과, 새어 나간 비밀번호를 넣어 보는 40만 번이 섞인다.
import { seeded } from '../cap-common/random.mjs';

const CUSTOMERS = 100_000;
const ATTEMPTS = 400_000;
const PER_ADDRESS = 4;
const LEAKED_RIGHT = 0.005; // 가정: 새어 나간 비밀번호 가운데 우리 쪽에서도 맞는 비율
const MAILBOX_TOO = 0.05; // 가정: 추가 확인까지 지나는 비율

// 손님: 열에 하나는 한 번 넘게 틀린 뒤 들어온다. 다섯에 하나는 백 명이 주소 하나를 함께 쓴다.
const customer = (random, index) => {
  let fails = 0;
  for (let p = 0.1; random() < p; p = 0.3) fails += 1;
  const shared = index % 5 === 0;
  return { fails, address: shared ? `office-${Math.floor(index / 500)}` : `home-${index}`, newDevice: random() < 0.03 };
};
export const makeDay = (seed) => {
  const random = seeded(seed);
  const customers = Array.from({ length: CUSTOMERS }, (_, index) => customer(random, index));
  const attack = Array.from({ length: ATTEMPTS }, (_, index) => ({
    order: index % PER_ADDRESS, address: `bot-${Math.floor(index / PER_ADDRESS)}`, right: random() < LEAKED_RIGHT, passes: random() < MAILBOX_TOO,
  }));
  return { customers, attack };
};

const failsBy = (customers) => {
  const count = new Map();
  for (const { address, fails } of customers) count.set(address, (count.get(address) ?? 0) + fails);
  return count;
};
// limit번 틀리면 그날은 막는다. 주소를 함께 쓰는 손님은 그 주소가 막힌 뒤에 온 만큼 막힌다.
const blockedByAddress = (customers, limit) => {
  const used = new Map();
  let blocked = 0;
  for (const { address, fails } of customers) {
    const before = used.get(address) ?? 0;
    if (before + fails >= limit) blocked += 1;
    used.set(address, Math.min(limit, before + fails));
  }
  return blocked;
};
export const outcome = ({ customers, attack }, rule) => {
  const { account = Infinity, address = Infinity, extra = false } = rule;
  let used = 0;
  let taken = 0;
  for (const one of attack) {
    if (one.order === 0) used = 0;
    if (used < address && one.right && (!extra || one.passes)) taken += 1;
    if (!one.right) used += 1;
  }
  const byAccount = customers.filter((one) => one.fails >= account).length;
  return { taken, blocked: byAccount + blockedByAddress(customers, address), asked: extra ? customers.filter((one) => one.newDevice).length : 0 };
};
export const RULES = [
  ['막지 않음', {}],
  ['계정마다 5번 틀리면 막음', { account: 5 }],
  ['주소마다 10번 틀리면 막음', { address: 10 }],
  ['주소마다 2번 틀리면 막음', { address: 2 }],
  ['낯선 기기는 한 번 더 확인', { extra: true }],
];
const n = (value) => value.toLocaleString('en-US');
const day = makeDay(15);
export const T1 = () => RULES.map(([label, rule]) => {
  const { taken, blocked, asked } = outcome(day, rule);
  return [label, n(taken), n(blocked), n(asked)];
});

const most = (counts) => Math.max(...counts);
export const signals = ({ customers, attack }) => {
  const fails = customers.reduce((sum, one) => sum + one.fails, 0);
  const wrong = attack.filter((one) => !one.right).length;
  const [homeMost, accountMost] = [[...failsBy(customers).values()].reduce((a, b) => Math.max(a, b), 0), customers.reduce((a, b) => Math.max(a, b.fails), 0)];
  const usual = fails / (fails + CUSTOMERS);
  return { accountMost: [accountMost, most([accountMost, 1])], homeMost: [homeMost, most([homeMost, PER_ADDRESS])],
    success: [CUSTOMERS, CUSTOMERS + ATTEMPTS - wrong], usual, now: (fails + wrong) / (fails + CUSTOMERS + ATTEMPTS) };
};
export const T2 = () => {
  const { accountMost, homeMost, success, usual, now } = signals(day);
  const percent = (value) => `${Math.round(value * 100)}%`;
  return [['한 계정에서 가장 많이 틀린 수', ...accountMost.map(n)], ['한 주소에서 가장 많이 틀린 수', ...homeMost.map(n)],
    ['성공한 로그인', ...success.map(n)], ['틀린 비율', percent(usual), percent(now)]];
};
