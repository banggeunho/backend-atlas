import { average, levels, mulberry32, searchArray, searchTree, touchedLeaves } from './model.mjs';
import { HALF, POSTGRES, Tree } from './tree.mjs';

const PER_PAGE = 300;
export const compareSearch = (size, seed) => {
  const random = mulberry32(seed);
  const targets = Array.from({ length: 20_000 }, () => Math.floor(random() * size));
  return { size, array: average(searchArray, size, PER_PAGE, targets), tree: average(searchTree, size, PER_PAGE, targets) };
};

export const insertAll = (size, seed) => {
  const random = mulberry32(seed);
  const keys = Array.from({ length: size }, (_, i) => i);
  for (let i = size - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  const tree = new Tree(PER_PAGE);
  keys.forEach((k) => tree.insert(k));
  return { splits: tree.splits, layers: tree.layers().map((l) => l.length) };
};

// 맨 오른쪽 잎에 이미 start개가 있을 때, 커지는 키를 이어 넣으며 고친 잎의 수
export const appendTouched = (start, inserts, rule) => {
  const tree = new Tree(PER_PAGE, rule);
  for (let i = 0; i < start; i += 1) tree.insert(i);
  tree.touched.clear();
  for (let i = 0; i < inserts; i += 1) tree.insert(start + i);
  return tree.touched.size;
};

if (process.argv[1] === import.meta.filename) {
  for (const size of [1e4, 1e5, 1e6, 1e8, 1e9]) for (const seed of [1, 2, 3]) console.log(JSON.stringify(compareSearch(size, seed)));
  for (const per of [2, 50, 300, 407]) console.log(per, levels(1e8, per).length, levels(1e8, per).join(' '));
  for (const size of [1e6, 1e7, 1e8, 1e9, 8.1e9, 1e10]) console.log(size, levels(size, 300).length);
  console.log('무작위 1000건이 닿는 잎', touchedLeaves(333_334, 1000));
  for (const seed of [1, 2, 3]) console.log('10만 건 넣기', insertAll(1e5, seed));
  for (const rule of [POSTGRES, HALF]) {
    const seen = Array.from({ length: 300 }, (_, i) => appendTouched(i + 1, 1000, rule));
    console.log('커지는 키 1000건', JSON.stringify(rule), Math.min(...seen), Math.max(...seen));
  }
  const t = new Tree(3);
  for (const k of [10, 20, 30, 40, 50, 25]) { t.insert(k); console.log(k, JSON.stringify(t.layers())); }
}
