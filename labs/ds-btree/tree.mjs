// 페이지 분할을 보여 주는 작은 B+tree. 키는 모두 잎에 있고, 위층에는 맨 왼쪽을 뺀 자식의 첫 키만 있다.
// PostgreSQL처럼 층의 맨 오른쪽 페이지는 왼쪽을 많이 채우고(잎 90%, 위층 70%), 나머지는 절반씩 나눈다.
export const POSTGRES = { leaf: 0.9, inner: 0.7 };
export const HALF = { leaf: 0.5, inner: 0.5 };
const leaf = (keys) => ({ keys, children: null });

const upper = (keys, key) => {
  const at = keys.findIndex((k) => key < k);
  return at < 0 ? keys.length : at;
};

const splitLeaf = (page, keep) => {
  const right = leaf(page.keys.splice(keep));
  return { key: right.keys[0], right };
};

const splitInner = (page, keep) => {
  const right = { keys: page.keys.splice(keep + 1), children: page.children.splice(keep + 1) };
  return { key: page.keys.pop(), right };
};

export class Tree {
  constructor(maxKeys, rightmost = POSTGRES) {
    this.maxKeys = maxKeys;
    this.rightmost = rightmost;
    this.root = leaf([]);
    this.splits = 0;
    this.touched = new Set(); // 키를 고친 잎
  }

  insert(key) {
    const added = this.#insertInto(this.root, key, true);
    if (added) this.root = { keys: [added.key], children: [this.root, added.right] };
  }

  #insertInto(page, key, last) {
    const at = upper(page.keys, key);
    if (!page.children) page.keys.splice(at, 0, key);
    else this.#insertChild(page, at, key, last);
    if (!page.children) this.touched.add(page);
    return this.#splitIfFull(page, last);
  }

  #insertChild(page, at, key, last) {
    const added = this.#insertInto(page.children[at], key, last && at === page.children.length - 1);
    if (!added) return;
    page.keys.splice(at, 0, added.key);
    page.children.splice(at + 1, 0, added.right);
  }

  #splitIfFull(page, last) {
    if (page.keys.length <= this.maxKeys) return null;
    this.splits += 1;
    const added = page.children ? splitInner(page, this.#keep('inner', last)) : splitLeaf(page, this.#keep('leaf', last));
    if (!page.children) this.touched.add(added.right);
    return added;
  }

  // 나눈 뒤 왼쪽에 남길 키의 수
  #keep(kind, last) {
    const half = kind === 'leaf' ? Math.ceil((this.maxKeys + 1) / 2) : Math.floor((this.maxKeys + 1) / 2);
    return last ? Math.max(half, Math.round(this.maxKeys * this.rightmost[kind])) : half;
  }

  // 위층부터 페이지마다 든 키를 돌려준다.
  layers() {
    const rows = [];
    let row = [this.root];
    while (row.length) {
      rows.push(row.map((p) => p.keys));
      row = row.flatMap((p) => p.children ?? []);
    }
    return rows;
  }
}
