// 손으로 따라가는 작은 예: 메모리 표는 키 세 개가 차면 정렬한 파일이 된다. null은 삭제 표시다.
export class SmallStore {
  constructor(limit = 3) { this.limit = limit; this.table = new Map(); this.files = []; }

  put(key, value) {
    this.table.set(key, value);
    if (this.table.size >= this.limit) this.flush();
  }

  remove(key) { this.put(key, null); }

  // 새 파일을 앞에 둔다
  flush() {
    this.files.unshift([...this.table].sort(([a], [b]) => a - b));
    this.table = new Map();
  }

  get(key) {
    if (this.table.has(key)) return { value: this.table.get(key), opened: 0 };
    for (const [i, file] of this.files.entries()) {
      const found = file.find(([k]) => k === key);
      if (found) return { value: found[1], opened: i + 1 };
    }
    return { value: undefined, opened: this.files.length };
  }
}

// files는 새것부터. 가장 오래된 자료까지 함께 합칠 때만 삭제 표시를 버린다.
export const mergeFiles = (files, withOldest) => {
  const newest = new Map();
  files.forEach((file) => file.forEach(([k, v]) => { if (!newest.has(k)) newest.set(k, v); }));
  return [...newest].filter(([, v]) => !(withOldest && v === null)).sort(([a], [b]) => a - b);
};
