// 로그인 제공자와 우리 서버를 메모리에 흉내 내고, 확인하는 값을 하나씩만 켠 채 세 가지 일을 일으킨다
import { createHash, randomBytes } from 'node:crypto';

const s256 = (text) => createHash('sha256').update(text).digest('base64url');

export const makeProvider = () => {
  const codes = new Map();
  return {
    // 사람이 제공자의 화면에서 허락하면 코드가 나온다
    allow: (user, { challenge, nonce }) => {
      const code = randomBytes(8).toString('hex');
      codes.set(code, { user, challenge, nonce });
      return code;
    },
    redeem: async (code, verifier) => {
      const one = codes.get(code);
      codes.delete(code);
      if (!one) throw new Error('없는 코드');
      if (!one.challenge && verifier) throw new Error('PKCE 없이 시작한 코드');
      if (one.challenge && s256(verifier ?? '') !== one.challenge) throw new Error('PKCE가 다름');
      return { iss: 'https://id.example', aud: 'shop', sub: one.user, nonce: one.nonce };
    },
  };
};

// uses: 켜 둔 확인. 켜지 않은 값은 아예 보내지 않는다.
export const makeShop = (provider, uses) => {
  const begin = (browser) => {
    browser.flow = { state: randomBytes(8).toString('hex'), nonce: randomBytes(8).toString('hex'), verifier: randomBytes(32).toString('base64url') };
    const { state, nonce, verifier } = browser.flow;
    return { state, nonce: uses.nonce ? nonce : undefined, challenge: uses.pkce ? s256(verifier) : undefined };
  };
  const back = async (browser, { code, state }) => {
    const flow = browser.flow ?? {};
    if (uses.state && state !== flow.state) throw new Error('state가 다름');
    const one = await provider.redeem(code, uses.pkce ? flow.verifier : undefined);
    if (uses.nonce && one.nonce !== flow.nonce) throw new Error('nonce가 다름');
    browser.user = one.sub;
  };
  return { begin, back };
};

const tried = async (work) => { try { return (await work()) ? '뚫림' : '막힘'; } catch { return '막힘'; } };
export const attacks = {
  // 훔친 사람이 자기 계정의 코드를 손님의 브라우저에 넣는다
  '손님의 브라우저에 남의 코드를 넣음': (uses) => tried(async () => {
    const [provider, thief, guest] = [makeProvider(), {}, {}];
    const shop = makeShop(provider, uses);
    const ask = shop.begin(thief);
    shop.begin(guest);
    await shop.back(guest, { code: provider.allow('훔친 사람', ask), state: ask.state });
    return guest.user === '훔친 사람';
  }),
  // 손님의 코드를 기록에서 보고 자기 브라우저에 넣는다
  '손님의 코드를 자기 브라우저에 넣음': (uses) => tried(async () => {
    const [provider, thief, guest] = [makeProvider(), {}, {}];
    const shop = makeShop(provider, uses);
    const code = provider.allow('손님', shop.begin(guest));
    const own = shop.begin(thief);
    await shop.back(thief, { code, state: own.state });
    return thief.user === '손님';
  }),
  // 비밀이 없는 앱의 코드를 가로채 제공자에게 바로 낸다
  '앱의 코드를 가로채 직접 바꿈': (uses) => tried(async () => {
    const provider = makeProvider();
    const code = provider.allow('손님', makeShop(provider, uses).begin({}));
    return (await provider.redeem(code)).sub === '손님';
  }),
};
const only = (name) => ({ state: false, nonce: false, pkce: false, [name]: true });
export const T1 = async () => Promise.all(Object.entries(attacks).map(async ([name, attack]) => [name, ...(await Promise.all(['none', 'state', 'nonce', 'pkce'].map((one) => attack(only(one)))))]));

const REGISTERED = 'https://www.shop.example/login/back';
export const ways = {
  '앞부분만': (url) => url.startsWith('https://www.shop.example'),
  '도메인만': (url) => /(^|\.)shop\.example$/.test(new URL(url).hostname),
  '글자 그대로': (url) => url === REGISTERED,
};
export const addresses = {
  '등록한 주소': REGISTERED,
  '우리의 다른 화면': 'https://www.shop.example/go?to=https://else.example',
  '맡겨 둔 블로그': 'https://blog.shop.example/login/back',
  '비슷하게 시작하는 남의 주소': 'https://www.shop.example.else.example/',
};
export const T2 = () => Object.entries(addresses).map(([name, url]) => [name, ...Object.values(ways).map((ok) => (ok(url) ? '허용' : '거절'))]);
