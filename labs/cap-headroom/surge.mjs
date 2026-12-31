// 손님이 갑자기 늘고, 서버는 한참 뒤에 는다. 1초씩 나눠 줄을 셈한다.
// patience: 이보다 오래 기다린 요청은 손님이 떠났지만 서버는 모른 채 처리한다
export const surge = ({ incoming, capacity, seconds, patience = Infinity, drop = false }) => {
  const line = []; // 온 때와 남은 수
  let [useful, wasted, dropped, longest, peak] = [0, 0, 0, 0, 0];
  let cleared = null;
  for (let now = 0; now < seconds; now += 1) {
    line.push({ at: now, count: incoming(now) });
    let left = capacity(now);
    while (line.length && drop && now - line[0].at > patience) dropped += line.shift().count;
    while (line.length && left > 0) {
      const head = line[0];
      const done = Math.min(left, head.count);
      const waited = now - head.at;
      longest = Math.max(longest, waited);
      if (waited > patience) wasted += done; else useful += done;
      head.count -= done;
      left -= done;
      if (!head.count) line.shift();
    }
    const waiting = line.reduce((sum, one) => sum + one.count, 0);
    if (waiting > peak) cleared = null;
    peak = Math.max(peak, waiting);
    if (peak && !waiting && cleared === null) cleared = now;
  }
  return { useful, wasted, dropped, longest, peak, cleared };
};
