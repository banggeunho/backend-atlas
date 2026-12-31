// 책에 실은 코드와 같은 내용이다. lab.test.mjs가 두 글이 같은지 확인한다.
// 음수면 a의 순위가 높다
const rank = (a, b) =>
  b.sold - a.sold || a.id - b.id;

const sink = (h) => {
  let at = 0;
  while (at * 2 + 1 < h.length) {
    // 더 적게 팔린 자식을 고른다
    let low = at * 2 + 1;
    const right = low + 1;
    if (right < h.length &&
        rank(h[right], h[low]) > 0)
      low = right;
    // 부모가 더 적게 팔렸으면 끝난다
    if (rank(h[at], h[low]) > 0) return;
    [h[at], h[low]] = [h[low], h[at]];
    at = low;
  }
};
const topK = async (rows, k) => {
  if (k < 1) return [];
  const heap = [];
  for await (const row of rows) {
    if (heap.length < k) {
      heap.push(row);
      // 작은 것이 앞이면 부모도 작다
      if (heap.length === k)
        heap.sort((a, b) => rank(b, a));
    } else if (rank(row, heap[0]) < 0) {
      heap[0] = row;
      sink(heap);
    }
  }
  return heap.sort(rank);
};

export { topK };
