import { posix } from 'node:path';

const decode = (value) => value.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code));

const isOutside = (link) => /^(https?:|data:|mailto:)/.test(link);

const targetOf = (page, link) => {
  const [path, hash] = decode(link).split('#');
  const file = path.split('?')[0];
  return { file: file ? posix.join(posix.dirname(page), file) : page, hash: hash && decodeURIComponent(hash) };
};

export const linksIn = (html) => [...html.matchAll(/\s(?:href|src|poster)="([^"]*)"/g)].map(([, link]) => link).filter((link) => !isOutside(link));

// 화면마다 가리키는 파일과 자리가 정말 있는지 본다.
export const brokenLinks = (pages, files) => {
  const ids = new Map(Object.entries(pages).map(([page, html]) => [page, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => decode(id)))]));
  const isBroken = ({ file, hash }) => !files.has(file) || Boolean(hash && ids.has(file) && !ids.get(file).has(hash));
  return Object.entries(pages).flatMap(([page, html]) =>
    [...new Set(linksIn(html))].filter((link) => isBroken(targetOf(page, link))).map((link) => `${page}: 없는 곳 ${link}`),
  );
};
