// 본문에 실은 준비 코드. 의존하는 것은 주입받는다.
export const createPreparation = ({ pool, size, loadPopularProducts, exit, log = console.error }) => {
  const state = { ready: false };
  const openAll = async () => {
    const got = await Promise.allSettled(Array.from({ length: size }, () => pool.connect()));
    const ok = got.filter((g) => g.status === 'fulfilled');
    ok.forEach((g) => g.value.release());
    if (ok.length < size) throw new Error(`연결 ${ok.length}개`);
  };
  const prepare = async () => {
    await openAll();
    await loadPopularProducts();
    state.ready = true;
  };
  state.started = prepare().catch((error) => { log('시작 실패', error); exit(1); });
  return state;
};
