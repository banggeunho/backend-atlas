// 이름 찾기와 바깥 서버를 흉내 내고, 주소를 확인하는 세 방법이 어디에 닿는지 본다
const OUTSIDE = '203.0.113.10';
const INSIDE = '169.254.169.254';

export const cases = {
  '안쪽 주소를 그대로': { url: `http://${INSIDE}/`, dns: {} },
  '안쪽 주소를 숫자 하나로': { url: 'http://2852039166/', dns: {} },
  '안쪽을 가리키는 이름': { url: 'http://pic.example/', dns: { 'pic.example': [INSIDE] } },
  '물을 때마다 답이 바뀌는 이름': { url: 'http://pic.example/', dns: { 'pic.example': [OUTSIDE, INSIDE] } },
  '바깥이 안쪽으로 넘김': { url: 'http://pic.example/', dns: { 'pic.example': [OUTSIDE] }, moves: { [OUTSIDE]: `http://${INSIDE}/` } },
};

const isNumber = (name) => /^[\d.]+$/.test(name);
const world = ({ dns, moves = {} }) => {
  const asked = {};
  const resolve = (name) => {
    if (isNumber(name)) return name;
    const answers = dns[name];
    asked[name] = (asked[name] ?? -1) + 1;
    return answers[Math.min(asked[name], answers.length - 1)];
  };
  return { resolve, moveOf: (ip) => moves[ip] };
};

// check: 요청 하나를 보내기 전에 보는 것. 연결할 주소를 돌려주거나 거절한다.
const run = (one, check) => {
  const { resolve, moveOf } = world(one);
  let url = one.url;
  for (let hop = 0; hop < 3; hop += 1) {
    const ip = check(url, resolve, hop);
    if (!ip) return '거절';
    if (ip === INSIDE) return '안쪽에 닿음';
    url = moveOf(ip);
    if (!url) return '바깥에 닿음';
  }
  return '거절';
};

export const waysOf = (isInside) => {
  const hostOf = (url) => new URL(url).hostname;
  return {
    // 받은 글자에 막을 주소가 있는지만 본다. 넘겨진 주소는 보지 않는다.
    text: (url, resolve, hop) => (hop === 0 && /169\.254\.|localhost|127\.0/.test(url) ? null : resolve(hostOf(url))),
    // 이름을 찾아 확인하고, 보낼 때 다시 찾는다
    twice: (url, resolve, hop) => (hop === 0 && isInside(resolve(hostOf(url))) ? null : resolve(hostOf(url))),
    // 연결할 바로 그 주소를 확인한다. 넘겨질 때마다 다시 본다.
    pinned: (url, resolve) => {
      const ip = resolve(hostOf(url));
      return isInside(ip) ? null : ip;
    },
  };
};
export const T1 = (isInside) => Object.entries(cases).map(([name, one]) => [name, ...Object.values(waysOf(isInside)).map((check) => run(one, check))]);
