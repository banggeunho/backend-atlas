export const percentile = (values, percent) => {
  if (values.length === 0) throw new Error('잰 값이 없음');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(Math.ceil((percent / 100) * sorted.length) - 1, 0)];
};

// 준비 구간이나 사용량을 읽는 동안 끝난 요청이 처리량에 섞이지 않게, 잰 구간에 끝난 것만 남긴다.
export const within = (calls, from, to) => calls.filter(({ at }) => at >= from && at < to);

// 서버마다 사용량을 읽은 시각이 다르므로, 늘어난 CPU 시간을 그 서버가 읽은 두 시각의 차이로 나눈 뒤 더한다.
export const cpusUsed = (before, after) =>
  after.reduce((total, now, i) => total + (now.cpuUs - before[i].cpuUs) / (now.atUs - before[i].atUs), 0);
