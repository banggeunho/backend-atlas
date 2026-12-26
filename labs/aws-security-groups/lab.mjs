import { DENY, PORT, stateful, stateless } from './firewall.mjs';
import { addRule, applyRules, build, connect, hold, observe } from './net.mjs';

const ROUNDS = 3;
const row = (cells) => console.log(cells.join('\t'));

const repeat = async (name, measure) => {
  const runs = [];
  for (let i = 0; i < ROUNDS; i += 1) runs.push(await measure(i));
  if (new Set(runs.map(String)).size > 1) throw new Error(`${name}: 결과가 갈림 ${runs.join(' / ')}`);
  return runs[0];
};

const EPHEMERAL = '32768:60999';
const FILTERS = [
  { name: '기억함, 8081 없음', rules: stateful([]), firstPort: 40_000 },
  { name: '기억함, 8081 허용', rules: stateful(), firstPort: 41_000 },
  { name: '기억 안 함, 응답 8081', rules: stateless(PORT), firstPort: 42_000 },
  { name: '기억 안 함, 응답 32768~', rules: stateless(EPHEMERAL), firstPort: 43_000 },
  { name: '위와 같고 출발 포트 2만', rules: stateless(EPHEMERAL), firstPort: 20_000 },
  { name: '응답 1024~, 출발 포트 2만', rules: stateless('1024:65535'), firstPort: 21_000 },
];

const mark = (seen) => (seen ? '도착' : '-');

const filter = async () => {
  row(['필터', '요청', '응답', '결과']);
  for (const { name, rules, firstPort } of FILTERS) {
    applyRules(rules);
    const cells = await repeat(name, (i) => {
      const { request, response, result } = observe(PORT, firstPort + i);
      return [mark(request), mark(response), result];
    });
    row([name, ...cells]);
  }
};

const CHANGES = [
  { name: '기억함, 허용 삭제', before: stateful(), change: () => applyRules(stateful([])) },
  { name: '기억 안 함, 허용 삭제', before: stateless('1024:65535'), change: () => applyRules([]) },
  { name: '기억함, 앞에 거부 추가', before: stateful(), change: () => addRule(DENY) },
];

const change = async () => {
  row(['바꾼 것', '새 연결', '열린 연결']);
  for (const { name, before, change: apply } of CHANGES) {
    const cells = await repeat(name, async () => {
      applyRules(before);
      const held = await hold();
      if (await held.check() !== '계속됨') throw new Error('바꾸기 전에 이미 응답이 없음');
      apply();
      const result = [connect(PORT), await held.check()];
      await held.close();
      return result;
    });
    row([name, ...cells]);
  }
};

const scenario = { filter, change }[process.argv[2] ?? 'filter'];
if (!scenario) throw new Error('사용법: node lab.mjs filter|change');
await build();
await scenario();
console.log(`\n줄마다 ${ROUNDS}번, 결과가 갈린 경우 0개`);
process.exit(0);
