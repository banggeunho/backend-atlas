const MIB = 1024 * 1024;

// 시작할 때보다 가장 많이 늘어난 양을 남긴다.
export const watchMemory = ({ read = process.memoryUsage, everyMs = 20 } = {}) => {
  const first = read();
  const peak = { ...first };
  const look = () => {
    const now = read();
    for (const key of ['rss', 'heapUsed', 'external']) peak[key] = Math.max(peak[key], now[key]);
  };
  const timer = setInterval(look, everyMs);
  const grown = (key) => (peak[key] - first[key]) / MIB;
  const stop = () => {
    look();
    clearInterval(timer);
    return { rss: grown('rss'), heapUsed: grown('heapUsed'), external: grown('external'), rssPeak: peak.rss / MIB, heapPeak: peak.heapUsed / MIB, heapFirst: first.heapUsed / MIB };
  };
  return { stop };
};
