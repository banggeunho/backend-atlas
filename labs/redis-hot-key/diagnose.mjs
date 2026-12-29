// 원고의 진단 순서를 코드로 옮긴 것. 서버마다 늘어난 양과 앱이 고른 1%의 표본만 보고 어떤 장면인지는 모른다.
const FAR = 1.5; // 나머지 평균의 1.5배를 넘으면 혼자 많다고 본다.

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const commandsOf = ({ reads, writes }) => reads + writes;
const busiest = (servers, amount) => {
  const at = servers.reduce((best, server, i) => (amount(server) > amount(servers[best]) ? i : best), 0);
  return { server: servers[at], value: amount(servers[at]), rest: mean(servers.filter((_, i) => i !== at).map(amount)) };
};
const alone = (value, rest) => value > rest * FAR;
const kindOf = ({ all, incr = 0 }) => {
  if (incr > all * 0.75) return '쓰기 핫키';
  return incr > all * 0.25 ? '읽기와 쓰기 핫키' : '읽기 핫키';
};

export const diagnose = ({ servers, sample }) => {
  const busy = busiest(servers, commandsOf);
  if (!alone(busy.value, busy.rest)) {
    const sent = busiest(servers, ({ bytes }) => bytes);
    return alone(sent.value, sent.rest) ? '큰 응답(7장)' : '한 대만 바쁘지 않음';
  }
  const total = servers.reduce((sum, server) => sum + commandsOf(server), 0);
  const [, seen] = sample.top[0];
  const without = busy.value - (seen.all / sample.total) * total;
  if (alone(without, busy.rest)) return '여러 키가 한 샤드에 모임(16장)';
  return kindOf(seen);
};
