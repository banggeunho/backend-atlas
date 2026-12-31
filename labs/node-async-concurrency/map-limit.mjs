// 정한 수의 반복이 목록 하나를 함께 꺼내 쓴다. 하나가 실패하면 취소를 알리고, 그 뒤에는 새 일을 시작하지 않는다.
// 돌려줄 때는 시작한 일이 모두 끝나 있다.
export async function mapLimit(items, max, work, outer) {
  // 값이 빠지면 아무 일도 하지 않고 성공한 것처럼 보이므로 바로 멈춘다
  if (!Number.isInteger(max) || max < 1) throw new Error('max는 1 이상의 정수여야 함');
  const stop = new AbortController();
  const signal = outer ? AbortSignal.any([outer, stop.signal]) : stop.signal;
  const results = new Array(items.length);
  const entries = items.entries();

  const run = async () => {
    for (const [i, item] of entries) {
      if (signal.aborted) return;
      results[i] = await work(item, signal);
    }
  };
  const runOrStop = () => run().catch((error) => stop.abort(error));

  await Promise.all(Array.from({ length: max }, runOrStop));
  signal.throwIfAborted();
  return results;
}
