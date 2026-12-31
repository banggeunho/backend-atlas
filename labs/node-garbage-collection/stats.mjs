export const percentile = (values, percent) => {
  if (values.length === 0) throw new Error('잰 값이 없음');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(Math.ceil((percent / 100) * sorted.length) - 1, 0)];
};
