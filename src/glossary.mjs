import { escapeHtml } from './text.mjs';

// 이 안의 글자는 누르는 요소나 제목, 책 이름, 도식, 코드라서 용어로 잇지 않는다.
const SKIP = new Set(['svg', 'button', 'summary', 'a', 'pre', 'h1', 'h2', 'h3', 'dt', 'small', 'cite']);
const PARTICLES = '은|는|이|가|을|를|의|에|로|으로|와|과|도|만|까지|부터|마다|처럼|보다|라|나|든|인|일|입|였|하|한|할|합|해|했|되|된|될|됩|돼|됐|시|당|별|들';
const TOKEN = /<code>([^<]*)<\/code>|<(\/?)([a-z][a-z0-9]*)[^>]*>|[^<]+/g;

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const endOf = (alias) => (/[가-힣]$/.test(alias) ? `(?=$|[^가-힣]|${PARTICLES})` : '(?![A-Za-z0-9_])');

export const termId = ({ term }) => `term-${term.replace(/[^가-힣A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

// "페이지"처럼 권마다 뜻이 다른 표기는 only에 적은 권에서만 잇는다.
export const entriesFor = (entries, book) => entries.filter((e) => !e.only || e.only.includes(book));

export const createMatcher = (entries) => {
  const byAlias = new Map(entries.flatMap((e) => e.aliases.map((a) => [escapeHtml(a), e])));
  const longestFirst = [...byAlias.keys()].sort((a, b) => b.length - a.length);
  const pattern = longestFirst.map((a) => escapeRegExp(a) + endOf(a)).join('|');
  return { byAlias, regex: byAlias.size ? new RegExp(`(?<![가-힣A-Za-z0-9_#&])(?:${pattern})`, 'g') : null };
};

const anchor = (entry, text, root) => `<a class="term" href="${root}glossary.html#${termId(entry)}" data-term="${termId(entry)}">${text}</a>`;

// 절마다, 그리고 접힌 카드마다 처음 나온 용어만 잇는다. 접힌 카드 안에서만 이으면 펼치지 않은 독자가 놓친다.
export const linkTerms = (html, { byAlias, regex }, root = '../') => {
  if (!regex) return { html, used: [] };
  const used = new Set();
  let scopes = [new Set()];
  let skipped = 0;

  const link = (entry, text) => {
    if (scopes.at(-1).has(entry)) return text;
    scopes.at(-1).add(entry);
    used.add(entry);
    return anchor(entry, text, root);
  };

  const enter = (name) => {
    if (name === 'h2') scopes = [new Set()];
    if (name === 'details') scopes.push(new Set());
    if (SKIP.has(name)) skipped += 1;
  };

  const leave = (name) => {
    if (name === 'details' && scopes.length > 1) scopes.pop();
    if (SKIP.has(name)) skipped -= 1;
  };

  const linkCode = (token, code) => (byAlias.has(code) ? link(byAlias.get(code), token) : token);

  const linked = html.replace(TOKEN, (token, code, closing, name) => {
    if (name) {
      (closing ? leave : enter)(name);
      return token;
    }
    if (skipped) return token;
    if (code !== undefined) return linkCode(token, code);
    return token.replace(regex, (word) => link(byAlias.get(word), word));
  });
  return { html: linked, used: [...used] };
};

const text = (value, path, max) => {
  if (typeof value !== 'string' || !value.trim()) return [`${path}: 비어 있음`];
  return value.length > max ? [`${path}: ${value.length}자, 상한 ${max}자`] : [];
};

export const repeated = (values) => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

const checkEntry = (entry, chapters, slugs) => [
  ...(entry.only ?? []).filter((s) => !slugs.has(s)).map((s) => `${entry.term}: 없는 권 ${s}`),
  ...text(entry.term, `${entry.term}.term`, 40),
  ...text(entry.is, `${entry.term}.is`, 160),
  ...(entry.aliases?.length ? [] : [`${entry.term}: 본문에서 찾을 표기가 없음`]),
  ...(chapters.has(entry.chapter) ? [] : [`${entry.term}: 없는 장 ${entry.chapter}`]),
];

export const checkGlossary = (entries, books) => {
  const chapters = new Set(books.flatMap((b) => b.chapters.map((c) => `${b.slug}/${c.slug}`)));
  const slugs = new Set(books.map((b) => b.slug));
  const sameAlias = [...slugs].flatMap((s) => repeated(entriesFor(entries, s).flatMap((e) => e.aliases ?? [])));
  return [
    ...entries.flatMap((e) => checkEntry(e, chapters, slugs)),
    ...[...new Set(sameAlias)].map((a) => `두 항목이 같은 표기를 씀: ${a}`),
    ...repeated(entries.map(termId)).map((id) => `두 항목의 주소가 같음: ${id}`),
  ];
};
