// 저장한 암호문을 고치거나 옮겼을 때 무엇이 나오는지 본다
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const key = randomBytes(32);
export const rows = [{ id: '손님 41', phone: '010-2345-6789' }, { id: '손님 42', phone: '010-9876-5432' }];

const ctr = {
  lock: (text) => {
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-ctr', key, iv);
    return Buffer.concat([iv, cipher.update(text), cipher.final()]);
  },
  open: (box) => {
    const cipher = createDecipheriv('aes-256-ctr', key, box.subarray(0, 16));
    return Buffer.concat([cipher.update(box.subarray(16)), cipher.final()]).toString();
  },
};

// 원고의 lock, open을 끼운다. where를 비우면 어느 줄인지 묶지 않은 것이다.
export const waysOf = ({ lock, open }) => ({
  ctr,
  gcm: { lock: (text) => lock(key, text, ''), open: (box) => open(key, box, '') },
  bound: { lock: (text, where) => lock(key, text, where), open: (box, where) => open(key, box, where) },
});

const attempt = (work, right) => {
  try {
    return work() === right ? '그대로 풀림' : '틀린 값이 풀림';
  } catch {
    return '오류';
  }
};
const flipped = (box) => {
  const copy = Buffer.from(box);
  copy[copy.length - 1] ^= 1;
  return copy;
};
const place = (row, column = 'phone') => `${column}:${row.id}`;

export const events = [
  (way) => attempt(() => way.open(way.lock(rows[0].phone, place(rows[0])), place(rows[0])), rows[0].phone),
  (way) => attempt(() => way.open(flipped(way.lock(rows[0].phone, place(rows[0]))), place(rows[0])), rows[0].phone),
  (way) => attempt(() => way.open(way.lock(rows[0].phone, place(rows[0])), place(rows[1])), rows[0].phone),
  (way) => attempt(() => way.open(way.lock(rows[0].phone, place(rows[0])), place(rows[0], 'memo')), rows[0].phone),
];

// 같은 열쇠와 같은 논스로 두 줄을 암호화하면, 한 줄의 원문을 아는 사람이 다른 줄을 계산해 낸다
const body = (text, nonce) => {
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  return Buffer.concat([cipher.update(text), cipher.final()]);
};
export const guess = (mine, other, nonceOf) => {
  const [a, b] = [body(mine, nonceOf()), body(other, nonceOf())];
  return Buffer.from(b.map((byte, at) => byte ^ a[at] ^ Buffer.from(mine)[at])).toString('latin1');
};
