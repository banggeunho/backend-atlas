import { escapeHtml } from './text.mjs';

export const SITE = 'https://banggeunho.github.io/backend-atlas/';
const NAME = '백엔드 아틀라스';

const MENU = [
  ['index.html', '책'],
  ['videos.html', '영상'],
  ['techniques.html', '기법 모음'],
  ['glossary.html', '용어 사전'],
];

const MARK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#a5cdf0" d="M2 2h9v12H2z"/><path fill="#f7d768" d="M12 2h10v7H12z"/><path fill="#f6a8a6" d="M12 10h10v12H12z"/><path fill="#abd89f" d="M2 15h9v7H2z"/></svg>';

const ICON = `data:image/svg+xml,${encodeURIComponent(MARK.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'))}`;

const menuItem = ([href, name], { root, current }) => `<li><a href="${root}${href}"${href === current ? ' aria-current="page"' : ''}>${name}</a></li>`;

// 찾기는 스크립트가 있어야 동작하므로 스크립트가 숨김을 푼다.
const header = (place) =>
  `<header class="site"><div><a class="brand" href="${place.root}index.html">${MARK}${NAME}</a><nav aria-label="주요 메뉴"><ul>${MENU.map((m) => menuItem(m, place)).join('')}</ul></nav><button type="button" class="find" data-find hidden>찾기</button></div></header>`;

const finder = (root) =>
  `<dialog class="finder" data-finder data-root="${root}" aria-label="찾기"><form><input type="search" autocomplete="off" aria-label="증상이나 낱말" placeholder="증상이나 낱말 (예: 재고, 느려, 멱등)"><button type="button">닫기</button></form><div data-found aria-live="polite"></div></dialog>`;

const meta = ({ title, description, path, image }) => {
  const shared = [['og:site_name', NAME], ['og:title', title], ['og:description', description], ['og:url', SITE + path], ['og:image', image && SITE + image]];
  return `<meta name="description" content="${escapeHtml(description)}">${shared
    .filter(([, value]) => value)
    .map(([name, value]) => `<meta property="${name}" content="${escapeHtml(value)}">`)
    .join('')}${image ? '<meta name="twitter:card" content="summary_large_image">' : ''}`;
};

const FOOTER = '<footer><div><p>사례와 쇼핑몰은 가상입니다. 측정값은 개인 PC에서 얻은 것이라 환경에 따라 달라집니다.</p><p>영상의 목소리는 AI로 만들었습니다.</p></div></footer>';

export const shell = ({ title, root = '', path = '', current = '', description = '증상에서 시작해 원리까지 그림과 영상으로 배우는 백엔드 학습 자료입니다.', image, wide = '', body }) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>${meta({ title, description, path, image })}<link rel="icon" href="${ICON}"><link rel="stylesheet" href="${root}assets/style.css"><link rel="stylesheet" href="${root}assets/regions.css"><link rel="stylesheet" href="${root}assets/site.css"></head>
<body>${header({ root, current })}${wide}<main>${body}</main>${FOOTER}${finder(root)}<script type="module" src="${root}assets/page.mjs"></script></body></html>`;
