// 정답을 아는 상품 목록을 만들고, 잇는 방법마다 맞고 틀린 수를 센다. 번호는 모두 지어낸 것이다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const BRANDS = ['소나무', '바다', '이슬', '모래', '구름'];
const KINDS = ['보온병', '물통', '텀블러', '머그컵'];
const VOLUMES = [350, 500];
export const digitsOf = (random, length) => Array.from({ length }, () => pickOne(random, 10)).join('');

// 우리 상품 400개: 브랜드 다섯, 종류 넷, 모델 열, 용량 둘.
const makeItems = (random, checkDigit) => {
  const make = (brand, kind, model, volume) => {
    const body = `8${digitsOf(random, 12).slice(1)}`;
    return { brand, kind, model: `${kind[0]}${100 + model}`, volume, gtin: body + checkDigit(body) };
  };
  return BRANDS.flatMap((brand) => KINDS.flatMap((kind) => Array.from({ length: 10 }, (_, model) => VOLUMES.map((volume) => make(brand, kind, model, volume))).flat()))
    .map((item, id) => ({ id, ...item, name: `${item.brand} ${item.kind} ${item.model} ${item.volume}ml` }));
};
// 판매처의 상품 1,000개. 번호가 없거나, 이웃 상품의 번호를 잘못 적었거나, 낱개를 둘씩 묶어 파는 것이 섞인다.
const makeListings = (random, items) => Array.from({ length: 1000 }, () => {
  const item = items[pickOne(random, items.length)];
  const luck = random();
  const pack = luck < 0.08 ? 2 : 1;
  const missing = luck > 0.9;
  const wrong = luck > 0.88 && !missing;
  const words = [item.brand, item.model, item.kind, random() < 0.05 ? '' : `${item.volume}ml`, pack === 2 ? '2개입' : ''].filter(Boolean);
  const gtin = wrong ? items[(item.id + 1) % items.length].gtin : item.gtin;
  return { name: words.join(' '), gtin: missing ? null : gtin, truth: pack === 1 ? item.id : null };
});
export const makeCatalog = (checkDigit) => {
  const random = seeded(9);
  const items = makeItems(random, checkDigit);
  return { items, listings: makeListings(random, items) };
};

const pieces = (name) => new Set(Array.from({ length: name.length - 1 }, (_, i) => name.slice(i, i + 2)));
export const likeness = (a, b) => {
  const [x, y] = [pieces(a), pieces(b)];
  const both = [...x].filter((piece) => y.has(piece)).length;
  return both / (x.size + y.size - both);
};
const read = (name) => ({
  brand: BRANDS.find((brand) => name.includes(brand)),
  model: name.match(/[가-힣]\d{3}(?!\d)/)?.[0],
  volume: Number(name.match(/(\d+)ml/)?.[1]) || null,
  pack: Number(name.match(/(\d+)개입/)?.[1] ?? 1),
});
// 잇지 않으면 null이다. gtinOf는 원고의 검사다.
export const makeWays = (gtinOf) => ({
  gtin: ({ items }) => {
    const byGtin = new Map(items.map((item) => [gtinOf(item.gtin), item.id]));
    return ({ gtin }) => byGtin.get(gtinOf(gtin)) ?? null;
  },
  name: ({ items }) => ({ name }) => {
    const [best] = items.map((item) => ({ id: item.id, score: likeness(name, item.name) })).sort((a, b) => b.score - a.score);
    return best.score >= 0.6 ? best.id : null;
  },
  both: ({ items }) => {
    const byGtin = new Map(items.map((item) => [gtinOf(item.gtin), item]));
    return ({ gtin, name }) => {
      const item = byGtin.get(gtinOf(gtin));
      const seen = read(name);
      const agrees = item && seen.pack === 1 && ['brand', 'model', 'volume'].every((key) => seen[key] === item[key]);
      return agrees ? item.id : null;
    };
  },
});
export const score = (way, catalog) => {
  const decide = way(catalog);
  const results = catalog.listings.map((listing) => ({ truth: listing.truth, got: decide(listing) }));
  const linked = results.filter(({ got }) => got !== null);
  const right = linked.filter(({ truth, got }) => truth === got).length;
  return { right, wrong: linked.length - right, left: results.length - linked.length };
};

// 번호를 잘못 적는 세 가지를 모두 만들어 검사를 통과한 비율을 낸다.
export const typos = (isValid, checkDigit, count = 1000) => {
  const random = seeded(13);
  const numbers = Array.from({ length: count }, () => { const body = digitsOf(random, 12); return body + checkDigit(body); });
  const swap = (gap) => (text) => Array.from({ length: text.length - gap }, (_, i) => {
    const digits = [...text];
    [digits[i], digits[i + gap]] = [digits[i + gap], digits[i]];
    return digits.join('');
  });
  const oneDigit = (text) => [...text].flatMap((digit, i) => Array.from({ length: 10 }, (_, d) => text.slice(0, i) + d + text.slice(i + 1)));
  const rate = (make) => {
    const wrong = numbers.flatMap((text) => make(text).filter((typo) => typo !== text));
    return wrong.filter(isValid).length / wrong.length;
  };
  return [oneDigit, swap(1), swap(2)].map(rate);
};
