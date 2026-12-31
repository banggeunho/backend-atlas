// 정산 파일을 확인하는 세 가지 방법과, 파일에 생기는 네 가지 일
import { createHash, createHmac, generateKeyPairSync, sign, verify } from 'node:crypto';

export const file = Buffer.from('seller,amount,account\n12,3400000,110-22-3333\n57,81000,220-11-9999\n');
const changed = Buffer.from(String(file).replace('110-22-3333', '999-88-7777'));
const broken = Buffer.from(file);
broken[30] ^= 1;

const sha = (bytes) => createHash('sha256').update(bytes).digest();
const mac = (key) => (bytes) => createHmac('sha256', key).update(bytes).digest();
const pair = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const shared = Buffer.from('결제사와 우리가 나눠 가진 값');

// make: 보내는 쪽이 만드는 값. outsider, checker: 저장소에 쓸 수 있는 사람, 확인만 하는 서버가 만들 수 있는 값
export const ways = {
  hash: { make: sha, outsider: sha, checker: sha, ok: (bytes, tag) => sha(bytes).equals(tag) },
  hmac: { make: mac(shared), outsider: mac('추측한 값'), checker: mac(shared), ok: (bytes, tag) => mac(shared)(bytes).equals(tag) },
  signature: {
    make: (bytes) => sign(null, bytes, pair.privateKey),
    outsider: (bytes) => sign(null, bytes, other.privateKey),
    checker: (bytes) => sign(null, bytes, other.privateKey),
    ok: (bytes, tag) => verify(null, bytes, pair.publicKey, tag),
  },
};

export const events = [
  (way) => way.ok(file, way.make(file)),
  (way) => way.ok(broken, way.make(file)),
  (way) => way.ok(changed, way.outsider(changed)),
  (way) => way.ok(changed, way.checker(changed)),
];

// 판매자 12의 3,400원과 판매자 123의 400원
export const joins = {
  glued: (one) => `${one.seller}${one.amount}`,
  comma: (one) => `${one.seller},${one.amount}`,
};
export const names = (join) => {
  const two = [{ seller: '1,2', amount: '3' }, { seller: '1', amount: '2,3' }].map(join);
  const one = [{ seller: '12', amount: '3400' }, { seller: '123', amount: '400' }].map(join);
  return { digits: one[0] === one[1], commas: two[0] === two[1] };
};
