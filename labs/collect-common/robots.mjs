// RFC 9309의 묶음 고르기와 경로 맞추기. 실습에 필요한 만큼만 만들었고 %로 적힌 글자는 다루지 않는다.
const linesOf = (text) => text.split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter((line) => line.includes(':'))
  .map((line) => [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]);

const groupsOf = (text) => {
  const groups = [];
  let naming = false;
  for (const [key, value] of linesOf(text)) {
    if (key === 'user-agent') {
      if (!naming) groups.push({ names: [], rules: [] });
      groups.at(-1).names.push(value.toLowerCase());
    } else if (['allow', 'disallow'].includes(key) && value) groups.at(-1)?.rules.push({ allow: key === 'allow', path: value });
    naming = key === 'user-agent';
  }
  return groups;
};
const matches = ({ path }, url) => {
  const end = path.endsWith('$');
  const body = (end ? path.slice(0, -1) : path).split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${end ? '$' : ''}`).test(url);
};
export const rulesFor = (text, name) => {
  const groups = groupsOf(text);
  const own = groups.filter(({ names }) => names.includes(name.toLowerCase()));
  return (own.length ? own : groups.filter(({ names }) => names.includes('*'))).flatMap(({ rules }) => rules);
};
export const isAllowed = (rules, url) => {
  const [best] = rules.filter((rule) => matches(rule, url)).sort((a, b) => b.path.length - a.path.length || b.allow - a.allow);
  return best?.allow ?? true;
};
