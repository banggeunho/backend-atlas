// 회수한 뒤에도 통과하는 시간과, 저장소에 묻는 횟수를 센다. 그리고 여러 가지 틀린 토큰을 만든다.
import { createHmac, generateKeyPairSync, sign, verify } from 'node:crypto';
import { seeded } from '../cap-common/random.mjs';

const USERS = 30_000;
const EVERY = 10; // 손님마다 요청 사이의 초
const SERVERS = 10;
const comma = (n) => Math.round(n).toLocaleString('en');

// 서버마다 세션을 hold초 동안 기억할 때 저장소에 가는 요청의 비율
const missRate = (hold) => {
  const random = seeded(7);
  const [seen, times] = [new Map(), 600];
  let [asked, all] = [0, 0];
  for (let user = 0; user < 500; user += 1) {
    for (let now = random() * EVERY; now < times; now += EVERY) {
      const key = `${user}:${Math.floor(random() * SERVERS)}`;
      const fresh = now - (seen.get(key) ?? -Infinity) < hold;
      if (!fresh) seen.set(key, now);
      if (now < 60) continue;
      all += 1;
      asked += fresh ? 0 : 1;
    }
  }
  return asked / all;
};

const PER_SECOND = USERS / EVERY;
const minutes = (seconds) => (seconds === 0 ? '없음' : seconds < 60 ? `${seconds}초` : seconds < 3600 ? `${seconds / 60}분` : `${seconds / 3600}시간`);
export const ways = () => [
  ['토큰, 24시간', 86_400, USERS / 86_400],
  ['토큰, 10분', 600, USERS / 600],
  ['토큰 10분, 회수 목록을 5초마다', 5, USERS / 600 + SERVERS / 5],
  ['세션, 서버가 30초 기억', 30, PER_SECOND * missRate(30)],
  ['세션, 늘 물어봄', 0, PER_SECOND],
].map(([name, late, asks]) => [name, minutes(late), asks < 1 ? '1번 안 됨' : `${comma(asks)}번`]);

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const login = generateKeyPairSync('ed25519');
const pem = login.publicKey.export({ type: 'spki', format: 'pem' });
const signed = (header, claims, make) => {
  const body = `${part(header)}.${part(claims)}`;
  return `${body}.${make(body)}`;
};
const good = { iss: 'https://login.shop.example', aud: 'orders', sub: '41', iat: 1000, exp: 1600 };
const byLogin = (body) => sign(null, Buffer.from(body), login.privateKey).toString('base64url');

export const now = 1200;
export const keys = new Map([['k1', login.publicKey]]);
const own = { alg: 'EdDSA', kid: 'k1' };
// 로그인 서버의 키로 제대로 서명하되 적는 것만 바꾼다
export const issue = (change) => signed(own, { ...good, ...change }, byLogin);
export const tokens = {
  '맞는 토큰': signed(own, good, byLogin),
  '내용을 고침': signed(own, { ...good, sub: '42' }, () => byLogin(`${part(own)}.${part(good)}`)),
  '서명 방식을 “없음”으로 적음': signed({ alg: 'none' }, good, () => ''),
  '공개 키를 비밀처럼 써서 HMAC': signed({ alg: 'HS256', kid: 'k1' }, good, (body) => createHmac('sha256', pem).update(body).digest('base64url')),
  '다른 서비스에 주려던 토큰': signed(own, { ...good, aud: 'reviews' }, byLogin),
  '기한이 지난 토큰': signed(own, { ...good, exp: 1100 }, byLogin),
};

// 잘못된 확인: 토큰이 적어 온 방식을 그대로 따르고, 서명만 본다
export const naive = (token) => {
  const [head, body, tag] = token.split('.');
  const { alg } = JSON.parse(Buffer.from(head, 'base64url'));
  const data = `${head}.${body}`;
  const checks = {
    none: () => true,
    HS256: () => createHmac('sha256', pem).update(data).digest('base64url') === tag,
    EdDSA: () => verify(null, Buffer.from(data), login.publicKey, Buffer.from(tag, 'base64url')),
  };
  if (!checks[alg]()) throw new Error('서명이 다름');
  return JSON.parse(Buffer.from(body, 'base64url'));
};
export const passes = (check) => (token) => {
  try { check(token); return '통과'; } catch { return '거절'; }
};
