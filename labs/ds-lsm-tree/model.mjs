// RocksDB의 단계별 병합을 본뜬 모형. 키와 순번만 담고, 옮긴 항목의 수를 센다. 실제 RocksDB의 값이 아니다.
// 한 칸(tick)은 메모리 표 하나가 차는 시간이다. 병합은 한 번에 하나만 하고, 한 칸에 speed개를 새로 쓴다.
import { mulberry32 } from './random.mjs';

export const SETTINGS = { table: 1000, trigger: 4, slowdown: 20, stop: 36, base: 4000, multiplier: 10 };

const file = (keys) => ({ keys, min: keys[0], max: keys.at(-1) });
const overlaps = (a, b) => a.min <= b.max && b.min <= a.max;
const has = (f, key) => {
  let low = 0;
  let high = f.keys.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (f.keys[mid] === key) return true;
    if (f.keys[mid] < key) low = mid + 1; else high = mid - 1;
  }
  return false;
};
const size = (files) => files.reduce((sum, f) => sum + f.keys.length, 0);
const union = (files) => Float64Array.from(new Set(files.flatMap((f) => Array.from(f.keys)))).sort();
const split = (keys, max) => Array.from({ length: Math.ceil(keys.length / max) }, (_, i) => file(keys.slice(i * max, (i + 1) * max)));

export class Leveled {
  constructor(settings = SETTINGS) {
    Object.assign(this, { settings, l0: [], levels: [[]], busy: null, written: 0, user: 0, cursor: [] });
  }

  flush(keys) {
    this.user += keys.length;
    const sorted = Float64Array.from(new Set(keys)).sort();
    this.written += sorted.length;
    this.l0.unshift(file(sorted));
  }

  target(i) { return this.settings.base * this.settings.multiplier ** i; }

  score(i) { return i < 0 ? this.l0.length / this.settings.trigger : size(this.levels[i]) / this.target(i); }

  // 목표를 가장 많이 넘은 단계부터 병합한다. L0는 모두, 그 아래는 파일 하나씩 고른다.
  pick() {
    const scores = [-1, ...this.levels.keys()].map((i) => [this.score(i), i]).filter(([s, i]) => (i < 0 ? s >= 1 : s > 1));
    if (!scores.length) return null;
    const [, level] = scores.sort((a, b) => b[0] - a[0])[0];
    const from = level < 0 ? [...this.l0] : [this.nextFile(level)];
    const into = this.levels[level + 1] ?? (this.levels[level + 1] = []);
    const touched = into.filter((f) => from.some((x) => overlaps(x, f)));
    const alone = !touched.length && from.every((a, i) => from.slice(i + 1).every((b) => !overlaps(a, b)));
    const made = alone ? from : split(union([...from, ...touched]), this.settings.table);
    return { level, from, touched, made, left: alone ? 0 : size(made), cost: alone ? 0 : size(made) };
  }

  nextFile(level) {
    const files = this.levels[level];
    const next = files.find((f) => f.min > (this.cursor[level] ?? -1)) ?? files[0];
    this.cursor[level] = next.min;
    return next;
  }

  apply({ level, from, touched, made, cost }) {
    if (level < 0) this.l0 = this.l0.filter((f) => !from.includes(f));
    else this.levels[level] = this.levels[level].filter((f) => !from.includes(f));
    this.levels[level + 1] = [...this.levels[level + 1].filter((f) => !touched.includes(f)), ...made].sort((a, b) => a.min - b.min);
    this.written += cost;
  }

  compact(speed) {
    let left = speed;
    while (left > 0) {
      this.busy ??= this.pick();
      if (!this.busy) return;
      const work = Math.min(left, this.busy.left);
      this.busy.left -= work;
      left -= work;
      if (this.busy.left > 0) return;
      this.apply(this.busy);
      this.busy = null;
    }
  }

  // 열어서 찾아본 파일의 수. 필터는 없고, 범위 밖의 파일은 건너뛴다.
  opened(key) {
    let count = 0;
    for (const f of [...this.l0, ...this.levels.flat()]) {
      if (key < f.min || key > f.max) continue;
      count += 1;
      if (has(f, key)) return count;
    }
    return count;
  }

  runs() { return this.l0.length + this.levels.filter((l) => l.length).length; }

  entries() { return size(this.l0) + size(this.levels.flat()); }
}

// 크기별 병합: 크기가 비슷한 정렬 묶음이 네 개 모이면 하나로 합친다. 병합은 바로 끝난다고 놓는다.
// 묶음의 자리는 크기로 정한다(네 배마다 한 자리). 새것이 늘 작은 쪽에 있어 순서가 지켜진다.
export class Tiered extends Leveled {
  constructor(settings) { super(settings); this.tiers = [[]]; }

  place(run, least) {
    const { table, trigger } = this.settings;
    const tier = Math.max(least, Math.floor(Math.log(run.keys.length / table) / Math.log(trigger) + 0.5));
    while (this.tiers.length <= tier) this.tiers.push([]);
    this.tiers[tier].unshift(run);
    return tier;
  }

  flush(keys) {
    super.flush(keys);
    let tier = this.place(this.l0.pop(), 0);
    while (this.tiers[tier].length >= this.settings.trigger) {
      const merged = file(union(this.tiers[tier]));
      this.written += merged.keys.length;
      this.tiers[tier] = [];
      tier = this.place(merged, tier);
    }
  }

  compact() {}

  opened(key) {
    let count = 0;
    for (const f of this.tiers.flat()) {
      if (key < f.min || key > f.max) continue;
      count += 1;
      if (has(f, key)) return count;
    }
    return count;
  }

  runs() { return this.tiers.flat().length; }

  entries() { return size(this.tiers.flat()); }
}

export const KEYS = {
  even: (random, space) => Math.floor(random() * space) * 2,
  hot: (random, space) => Math.floor(random() ** 4 * space) * 2,
  growing: (random, space, i) => i * 2,
};

// 짝수 키만 쓰므로 홀수 키는 늘 없다.
export const run = ({ store, ticks, speed, space = 100_000, seed = 1, keys = KEYS.even, warm = 0, samples = 200, every = 5 }) => {
  const random = mulberry32(seed);
  const probe = mulberry32(seed + 1000);
  const { table, stop } = store.settings;
  const seen = new Set();
  const found = [];
  let waited = 0;
  let l0Max = 0;
  let count = 0;
  let base = { written: 0, user: 0 };
  const list = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    if (tick === warm) base = { written: store.written, user: store.user };
    if (store.l0.length >= stop) { if (tick >= warm) waited += 1; }
    else {
      const batch = Array.from({ length: table }, () => keys(random, space, count++));
      batch.forEach((k) => { if (!seen.has(k)) { seen.add(k); list.push(k); } });
      store.flush(batch);
    }
    // 최댓값은 파일을 막 내린, 병합하기 전에 본다
    if (tick >= warm) l0Max = Math.max(l0Max, store.l0.length);
    store.compact(speed(tick));
    if (tick >= warm && tick % every === 0) {
      let hit = 0;
      let miss = 0;
      const top = list.length;
      for (let i = 0; i < samples; i += 1) {
        const key = list[Math.floor(probe() * top)];
        hit += store.opened(key);
        miss += store.opened(key + 1);
      }
      found.push({ tick, l0: store.l0.length, runs: store.runs(), hit: hit / samples, miss: miss / samples, space: store.entries() / seen.size });
    }
  }
  const mean = (k) => found.reduce((sum, f) => sum + f[k], 0) / found.length;
  return {
    amplification: (store.written - base.written) / (store.user - base.user),
    l0: mean('l0'), l0Max, runs: mean('runs'), hit: mean('hit'), miss: mean('miss'), space: mean('space'),
    waited: waited / (ticks - warm), found,
  };
};
