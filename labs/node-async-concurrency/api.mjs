const HOST = process.env.STOCK_URL ?? 'http://stock:8080';

export const fetchStock = async (id, { signal, query = '' } = {}) => {
  const response = await fetch(`${HOST}/stock/${id}${query}`, { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(`재고 조회 실패 ${response.status}: ${id}`);
  return body.stock;
};

export const readStats = async () => (await fetch(`${HOST}/stats`)).json();
export const resetStock = async () => (await fetch(`${HOST}/reset`)).text();
