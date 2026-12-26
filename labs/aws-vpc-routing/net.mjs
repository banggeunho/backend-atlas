import { execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { HOSTS, IGW_IP, VPC, device, forwardedBytes, igwCommands, natCommands, routerCommands } from './vpc.mjs';

export const API_IP = '198.51.100.20';
export const S3_IP = '192.0.2.10';
const NATS = ['nat-a', 'nat-b'];

const run = (command) => execSync(command, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
const inside = (ns, command) => run(`ip netns exec ${ns} ${command}`);

// 네임스페이스는 케이블 건너편 장비의 이 주소로 패킷을 넘긴다.
// 인터넷 게이트웨이는 양쪽을 잇는 장비라 두 주소가 달라야 한다.
const ROUTER = '169.254.0.1';
const OUTSIDE = '169.254.1.1';

const connect = (ns, dev, peerDev, address = ROUTER, peer = run) => {
  peer(`ip link add ${peerDev} type veth peer name ${dev} netns ${ns}`);
  peer(`ip addr add ${address}/32 dev ${peerDev}`);
  peer(`ip link set ${peerDev} up`);
  inside(ns, `ip link set ${dev} up`);
};

const addHost = ([name, { ip }]) => {
  run(`ip netns add ${name}`);
  connect(name, 'eth0', device(name));
  inside(name, `ip addr add ${ip}/32 dev eth0`);
  inside(name, `ip route add default via ${ROUTER} dev eth0 onlink`);
};

const addGateway = () => {
  run('ip netns add igw');
  connect('igw', 'eth0', device('igw'));
  inside('igw', `ip addr add ${IGW_IP}/32 dev eth0`);
  inside('igw', `ip route add ${VPC} via ${ROUTER} dev eth0 onlink`);
  igwCommands().forEach((command) => inside('igw', command));
};

const addOutside = (name, ip) => {
  run(`ip netns add ${name}`);
  connect(name, 'eth0', `to-${name}`, OUTSIDE, (command) => inside('igw', command));
  inside(name, `ip addr add ${ip}/32 dev eth0`);
  inside(name, `ip route add default via ${OUTSIDE} dev eth0 onlink`);
  inside('igw', `ip route add ${ip} dev to-${name}`);
};

const addEndpoint = () => {
  connect('s3', 'eth1', device('s3'));
  inside('s3', `ip route add ${VPC} via ${ROUTER} dev eth1 onlink`);
};

const startNat = (nat) => natCommands(HOSTS[nat].ip).forEach((command) => inside(nat, command));

const checkForwarding = (ns) => {
  if (inside(ns, 'cat /proc/sys/net/ipv4/ip_forward').trim() !== '1') throw new Error(`${ns}에서 ip_forward가 꺼져 있음`);
};

const startServer = async (ns) => {
  const child = spawn('ip', ['netns', 'exec', ns, 'node', 'server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
};

export const build = async () => {
  Object.entries(HOSTS).forEach(addHost);
  NATS.forEach(startNat);
  addGateway();
  addOutside('api', API_IP);
  addOutside('s3', S3_IP);
  addEndpoint();
  ['igw', ...NATS].forEach(checkForwarding);
  await Promise.all(['api', 's3'].map(startServer));
};

const clearRules = () =>
  run('ip rule show').split('\n').filter((l) => /^1\d{3}:/.test(l)).forEach((l) => run(`ip rule del priority ${l.split(':')[0]}`));

export const applyRouting = (routing) => {
  clearRules();
  routerCommands(routing).forEach((command) => run(command));
};

export const request = (host, url) => JSON.parse(inside(host, `node client.mjs ${url}`));

export const natBytes = () =>
  NATS.reduce((sum, nat) => sum + forwardedBytes(inside(nat, 'iptables -nvxL FORWARD')), 0);
