// 링크를 따라가면 같은 상품이 여러 주소로 나오는 가짜 사이트와, 다시 가는 규칙의 계산.
import { pickOne, seeded } from '../collect-common/random.mjs';

const ITEMS = 500;
const HOST = 'https://ra.example';
const CATEGORIES = ['cup', 'bottle', 'dish', 'pan', 'tray'];
const PER_LIST = 20;

// 상품 500개는 목록 다섯에 100개씩 나뉜다. 정렬과 보기 방식이 달라도 목록의 상품은 같다.
export const linksOf = (href) => {
  const url = new URL(href);
  const [, kind, name] = url.pathname.split('/');
  if (kind === 'item') return Array.from({ length: 8 }, (_, i) => `${HOST}/item/${(Number(name) * 7 + i * 31) % ITEMS}?ref=${name}`);
  const page = Number(url.searchParams.get('page') ?? 1);
  const category = CATEGORIES.indexOf(name);
  const items = Array.from({ length: PER_LIST }, (_, i) => `${HOST}/item/${category * 100 + (page - 1) * PER_LIST + i}?from=${name}-${page}`);
  const next = page < 5 ? [1, 2, 3, 4].map((sort) => `${HOST}/list/${name}?sort=${sort}&page=${page + 1}`) : [];
  const filters = Array.from({ length: 6 }, (_, i) => `${HOST}/list/${name}?page=${page}&view=${i}&sort=${url.searchParams.get('sort') ?? 0}`);
  return [...items, ...next, ...filters];
};
export const crawl = (keyOf, budget) => {
  const queue = CATEGORIES.map((name) => keyOf(`${HOST}/list/${name}`));
  const known = new Set(queue);
  const items = new Set();
  let sent = 0;
  while (sent < budget && sent < queue.length) {
    const href = queue[sent];
    sent += 1;
    const id = new URL(href).pathname.match(/^\/item\/(\d+)$/)?.[1];
    if (id) items.add(id);
    for (const key of linksOf(href).map(keyOf)) {
      if (key === null || known.has(key)) continue;
      known.add(key);
      queue.push(key);
    }
  }
  return { sent, left: queue.length - sent, items: items.size };
};

// 상품의 10%는 이틀에 한 번쯤, 나머지는 두 달에 한 번쯤 바뀐다. 하루에 정한 수만 본다.
export const revisit = (nextEvery, { count = 2000, days = 120, perDay = 400 } = {}) => {
  const random = seeded(3);
  const pages = Array.from({ length: count }, (_, id) => ({ id, often: id % 10 === 0, every: 5, next: pickOne(random, 5), changed: false, last: null }));
  let [wrong, calls, longest] = [0, 0, 0];
  for (let day = 0; day < days; day += 1) {
    for (const page of pages) if (random() < (page.often ? 0.5 : 1 / 60)) page.changed = true;
    const due = pages.filter((page) => page.next <= day).sort((a, b) => a.next - b.next).slice(0, perDay);
    for (const page of due) {
      if (day >= 30) longest = Math.max(longest, day - (page.last ?? day));
      page.last = day;
      page.every = nextEvery(page.every, page.changed);
      page.changed = false;
      page.next = day + page.every;
    }
    if (day < 30) continue;
    calls += due.length;
    wrong += pages.filter((page) => page.changed).length;
  }
  return { perDay: Math.round(calls / (days - 30)), wrong: Math.round(wrong / (days - 30)), longest };
};
