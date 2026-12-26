export const percentile = (values, ratio) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
};
export const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
