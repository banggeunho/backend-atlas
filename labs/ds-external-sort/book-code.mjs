// 책에 실은 코드와 같은 내용이다. lab.test.mjs가 두 글이 같은지 확인한다.
const before = (a, b) =>
  a.line < b.line ||
  (a.line === b.line && a.run < b.run);

async function* merge(runs) {
  const files = runs.map(
    (r) => r[Symbol.asyncIterator]());
  const read = async (run) => {
    const { value, done } =
      await files[run].next();
    return done
      ? null : { line: value, run };
  };
  const heap = [];
  for (const run of files.keys()) {
    const first = await read(run);
    if (first) heap.push(first);
  }
  // 작은 것부터 정렬하면 힙이다
  heap.sort((a, b) =>
    before(a, b) ? -1 : 1);
  while (heap.length) {
    const { line, run } = heap[0];
    yield line;
    // 다 읽은 묶음의 자리는 끝의 것으로 메운다
    const next =
      (await read(run)) ?? heap.pop();
    if (heap.length) heap[0] = next;
    sink(heap, before);
  }
}

// 여기부터는 책에 싣지 않은 부분이다. 5장의 sink와 같은 일을 한다.
function sink(heap, before) {
  let at = 0;
  while (at * 2 + 1 < heap.length) {
    let low = at * 2 + 1;
    if (low + 1 < heap.length && before(heap[low + 1], heap[low])) low += 1;
    if (before(heap[at], heap[low])) return;
    [heap[at], heap[low]] = [heap[low], heap[at]];
    at = low;
  }
}

export { merge };
