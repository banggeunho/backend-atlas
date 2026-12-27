// 크기 k인 최소 힙으로 상위 k개를 고른다. 비교와 교체 횟수를 함께 센다.
export const bySold = (a, b) => a.sold - b.sold || b.id - a.id; // 동점이면 id가 작은 쪽이 높은 순위

export const counting = (compare) => {
  const counted = (a, b) => {
    counted.calls += 1;
    return compare(a, b);
  };
  counted.calls = 0;
  return counted;
};

const smallerChild = (heap, at, compare) => {
  const left = at * 2 + 1;
  const right = left + 1;
  if (right < heap.length && compare(heap[right], heap[left]) < 0) return right;
  return left;
};

const sinkTop = (heap, compare) => {
  let at = 0;
  while (at * 2 + 1 < heap.length) {
    const child = smallerChild(heap, at, compare);
    if (compare(heap[at], heap[child]) <= 0) return;
    [heap[at], heap[child]] = [heap[child], heap[at]];
    at = child;
  }
};

const raiseLast = (heap, compare) => {
  let at = heap.length - 1;
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (compare(heap[parent], heap[at]) <= 0) return;
    [heap[at], heap[parent]] = [heap[parent], heap[at]];
    at = parent;
  }
};

export class TopK {
  constructor(k, compare = bySold) {
    this.k = k;
    this.compare = compare;
    this.heap = [];
    this.replaced = 0;
  }

  add(item) {
    if (this.heap.length < this.k) {
      this.heap.push(item);
      raiseLast(this.heap, this.compare);
      return;
    }
    if (this.compare(item, this.heap[0]) <= 0) return;
    this.heap[0] = item;
    this.replaced += 1;
    sinkTop(this.heap, this.compare);
  }

  // 순위가 높은 것부터
  list() {
    return [...this.heap].sort((a, b) => this.compare(b, a));
  }
}
