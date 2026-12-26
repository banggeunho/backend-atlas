import { AGENTS, call, createStats, summarize } from './caller.mjs';

const { agent, options, hosts, port, perSecond, seconds, connectMs, waitMs } = JSON.parse(process.argv[2]);
const pick = AGENTS[agent](options);
const stats = createStats();
const calls = [];
const startedAt = performance.now();

const total = perSecond * seconds;
const sendNext = () => {
  calls.push(call({ host: hosts[calls.length % hosts.length], port, agent: pick(), connectMs, waitMs }, stats));
  if (calls.length === total) return finish();
  setTimeout(sendNext, startedAt + (calls.length * 1_000) / perSecond - performance.now());
};
const finish = async () => {
  await Promise.all(calls);
  console.log(JSON.stringify(summarize(stats)));
  process.exit(0);
};
sendNext();
