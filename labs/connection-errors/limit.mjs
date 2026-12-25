// 기다리는 일이 일어나지 않아도 실험이 끝나도록 제한을 둔다.
export const within = async (ms, what, work) => {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: ${ms / 1000}초 안에 끝나지 않음`)), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
};
