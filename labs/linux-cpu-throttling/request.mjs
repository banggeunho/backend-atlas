export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const createGet = (host) => async (path) => {
  const response = await fetch(`http://${host}:3000${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${host}${path}가 ${response.status}로 답함`);
  return response.json();
};

export const waitReady = async (get, left = 60) => {
  try {
    await get('/stock');
  } catch (error) {
    if (left === 0) throw error;
    await pause(500);
    await waitReady(get, left - 1);
  }
};
