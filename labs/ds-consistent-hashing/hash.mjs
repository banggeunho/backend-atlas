import { createHash } from 'node:crypto';

// 같은 키를 여러 방법에 넣으므로 계산한 해시를 잠시 기억한다.
const LIMIT = 200_000;
const known = new Map();
export const hash32 = (text) => {
  const kept = known.get(text);
  if (kept !== undefined) return kept;
  const value = createHash('md5').update(text).digest().readUInt32LE(0);
  if (known.size >= LIMIT) known.clear();
  known.set(text, value);
  return value;
};

// Redis Cluster 명세의 CRC16(XMODEM)
const step = (crc) => (crc & 0x8000 ? ((crc << 1) ^ 0x1021) : crc << 1) & 0xffff;
const TABLE = Array.from({ length: 256 }, (_, byte) => {
  let crc = byte << 8;
  for (let i = 0; i < 8; i += 1) crc = step(crc);
  return crc;
});
export const crc16 = (text) => {
  let crc = 0;
  for (const byte of Buffer.from(text)) crc = ((crc << 8) & 0xffff) ^ TABLE[(crc >> 8) ^ byte];
  return crc;
};
