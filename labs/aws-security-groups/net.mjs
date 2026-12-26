import { execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { APP, STOCK, countRequest, countResponse, countedPackets, toCommands } from './firewall.mjs';

const ROUTER = '169.254.0.1';
const run = (command) => execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const inside = (ns, command) => run(`ip netns exec ${ns} ${command}`);

const addHost = (name, ip) => {
  run(`ip netns add ${name}`);
  run(`ip link add r-${name} type veth peer name eth0 netns ${name}`);
  run(`ip addr add ${ROUTER}/32 dev r-${name}`);
  run(`ip link set r-${name} up`);
  run(`ip route add ${ip} dev r-${name}`);
  inside(name, 'ip link set eth0 up');
  inside(name, `ip addr add ${ip}/32 dev eth0`);
  inside(name, `ip route add default via ${ROUTER} dev eth0 onlink`);
};

const start = (ns, script) => {
  const child = spawn('ip', ['netns', 'exec', ns, 'node', script], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return { child, next: async () => (await lines.next()).value };
};

export const build = async () => {
  addHost('app', APP);
  addHost('stock', STOCK);
  await start('stock', 'server.mjs').next();
};

export const applyRules = (rules) => toCommands(rules).forEach((command) => run(command));

export const addRule = (rule) => run(`iptables ${rule}`);

export const connect = (port, clientPort = 0) => inside('app', `node client.mjs ${port} ${clientPort}`).trim();

const watch = (ns, rule) => {
  inside(ns, 'iptables -F INPUT');
  inside(ns, rule);
  return () => countedPackets(inside(ns, 'iptables -nvxL INPUT')) > 0;
};

export const observe = (port, clientPort) => {
  const request = watch('stock', countRequest(clientPort));
  const response = watch('app', countResponse(clientPort));
  const result = connect(port, clientPort);
  return { request: request(), response: response(), result };
};

// 연결 하나를 열어 둔 채 부를 때마다 메시지가 오가는지 확인한다.
export const hold = async () => {
  const { child, next } = start('app', 'holder.mjs');
  if (await next() !== 'open') throw new Error('연결을 열지 못함');
  const check = async () => {
    child.stdin.write('check\n');
    return next();
  };
  const close = async () => {
    child.kill('SIGKILL');
    await once(child, 'exit');
  };
  return { check, close };
};
