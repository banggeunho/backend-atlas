import { createHash } from 'node:crypto';

// 해시 하나에서 큰 수 두 개를 꺼낸다
const two = (id) => {
  const hash = createHash('sha1')
    .update(id).digest();
  return [hash.readUIntLE(0, 6),
    hash.readUIntLE(6, 6)];
};

export const createFilter = (bits, k) => {
  const bytes = new Uint8Array(
    Math.ceil(bits / 8));
  const spots = (id) => {
    const [a, b] = two(id);
    return Array.from({ length: k },
      (_, i) => (a + i * b) % bits);
  };
  const isOn = (n) =>
    bytes[Math.floor(n / 8)]
      & (1 << (n % 8));
  return {
    add(id) {
      spots(id).forEach((n) => {
        bytes[Math.floor(n / 8)] |=
          1 << (n % 8);
      });
    },
    maybeHas: (id) =>
      spots(id).every(isOn),
    bytes,
  };
};
