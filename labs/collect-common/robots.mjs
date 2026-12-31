// RFC 9309의 묶음 고르기와 경로 맞추기. 실습에 필요한 만큼만 만들었다.
const linesOf = (text) => text.split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter((line) => line.includes(':'))
  .map((line) => [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]);

const groupsOf = (text) => {
  const groups = [];
  let naming = false;
  for (const [key, value] of linesOf(text)) {
    if (key === 'user-agent') {
      if (!naming) groups.push({ names: [], rules: [] });
      groups.at(-1).names.push(value.toLowerCase());
    } else if (['allow', 'disallow'].includes(key)) {
      if (value) groups.at(-1)?.rules.push({ allow: key === 'allow', path: value });
    } else continue; // Sitemap 같은 다른 줄은 묶음을 가르지 않는다
    naming = key === 'user-agent';
  }
  return groups;
};
// 예약되지 않은 글자는 %로 적혀 있어도 풀고, ASCII가 아닌 글자는 %로 바꿔 견준다.
const normal = (path) => path.replace(/[^\x00-\x7F]+/g, encodeURIComponent)
  .replace(/%[0-9a-f]{2}/gi, (code) => (/[\w.~-]/.test(decodeURIComponent(`${Number.parseInt(code.slice(1), 16) < 128 ? code : '%21'}`)) ? decodeURIComponent(code) : code.toUpperCase()));
const matches = ({ path }, url) => {
  const end = path.endsWith('$');
  const body = normal(end ? path.slice(0, -1) : path).split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${end ? '$' : ''}`).test(normal(url));
};
export const rulesFor = (text, name) => {
  const groups = groupsOf(text);
  const own = groups.filter(({ names }) => names.includes(name.toLowerCase()));
  return (own.length ? own : groups.filter(({ names }) => names.includes('*'))).flatMap(({ rules }) => rules);
};
export const isAllowed = (rules, url) => {
  const [best] = rules.filter((rule) => matches(rule, url)).sort((a, b) => normal(b.path).length - normal(a.path).length || b.allow - a.allow);
  return best?.allow ?? true;
};
