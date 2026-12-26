// CloudFront 문서의 규칙: 헤더에서 앞의 50개까지만 읽고, 대소문자를 구분하지 않으며, 태그에는 와일드카드가 없다.
// 헤더 8,192바이트와 태그당 256자 제한은 생략했다.
const MAX_TAGS = 50;

export const readTags = (header = '') =>
  new Set(header.split(',').slice(0, MAX_TAGS).map((tag) => tag.trim().toLowerCase()).filter(Boolean));

const matcher = (item) => {
  if (item.startsWith('#')) return (_, { tags }) => tags.has(item.slice(1).toLowerCase());
  if (item.endsWith('*')) return (path) => path.startsWith(item.slice(0, -1));
  return (path) => path === item;
};

export const createCache = () => {
  const entries = new Map();
  return {
    get: (path) => entries.get(path),
    put: (path, body, tagHeader) => entries.set(path, { body, tags: readTags(tagHeader) }),
    invalidate: (items) => {
      const matches = items.map(matcher);
      const paths = [...entries].filter(([path, entry]) => matches.some((match) => match(path, entry)));
      paths.forEach(([path]) => entries.delete(path));
      return paths.length;
    },
  };
};
