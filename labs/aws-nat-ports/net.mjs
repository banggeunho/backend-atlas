import { execFile, execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { APP, PAYMENT, SHIPPING, toCommands } from './nat.mjs';

const ROUTER = '169.254.0.1';
const run = (command) => execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const inside = (ns, command) => run(`ip netns exec ${ns} ${command}`);

const addHost = (name, ips) => {
  run(`ip netns add ${name}`);
  run(`ip link add r-${name} type veth peer name eth0 netns ${name}`);
  run(`ip addr add ${ROUTER}/32 dev r-${name}`);
  run(`ip link set r-${name} up`);
  inside(name, 'ip link set eth0 up');
  ips.forEach((ip) => {
    run(`ip route add ${ip} dev r-${name}`);
    inside(name, `ip addr add ${ip}/32 dev eth0`);
  });
  inside(name, `ip route add default via ${ROUTER} dev eth0 onlink`);
};

export const build = () => {
  addHost('app', [APP]);
  addHost('outside', [PAYMENT, SHIPPING]);
};

export const setNat = (nat) => toCommands(nat).forEach((command) => run(command));

export const startPayment = async ({ port, replyMs, idleMs }) => {
  const child = spawn('ip', ['netns', 'exec', 'outside', 'node', 'server.mjs', port, replyMs, idleMs].map(String), { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  return async () => {
    child.kill('SIGKILL');
    await once(child, 'exit');
  };
};

export const send = async (plan) => {
  const { stdout } = await promisify(execFile)('ip', ['netns', 'exec', 'app', 'node', 'client.mjs', JSON.stringify(plan)]);
  return JSON.parse(stdout);
};
