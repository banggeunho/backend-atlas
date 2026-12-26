import { execSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { HOSTS, RESOLVER, SECRET, VPCS, answerFor, endpointRules, localRoutes, peerDevice, peeringRoutes, router } from './vpc.mjs';

const run = (command) => execSync(command, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
const inside = (ns, command) => run(`ip netns exec ${ns} ${command}`);
const GATEWAY = '169.254.0.1';

const cable = (nsA, devA, nsB, devB) => {
  run(`ip link add ${devA} netns ${nsA} type veth peer name ${devB} netns ${nsB}`);
  inside(nsA, `ip link set ${devA} up`);
  inside(nsB, `ip link set ${devB} up`);
};

const start = async (ns, args) => {
  const child = spawn('ip', ['netns', 'exec', ns, 'node', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
};

const addVpc = (vpc) => {
  const ns = router(vpc);
  run(`ip netns add ${ns}`);
  inside(ns, 'ip link set lo up');
  inside(ns, `ip addr add ${GATEWAY}/32 dev lo`);
  inside(ns, `ip addr add ${RESOLVER}/32 dev lo`);
  localRoutes(vpc).forEach((command) => inside(ns, command));
  if (inside(ns, 'cat /proc/sys/net/ipv4/ip_forward').trim() !== '1') throw new Error(`${ns}에서 ip_forward가 꺼져 있음`);
};

const addHost = ([name, { vpc, ip }]) => {
  run(`ip netns add ${name}`);
  cable(name, 'eth0', router(vpc), name);
  inside(name, `ip addr add ${ip}/32 dev eth0`);
  inside(name, `ip route add default via ${GATEWAY} dev eth0 onlink`);
  inside(router(vpc), `ip addr add ${GATEWAY}/32 dev ${name}`);
  inside(router(vpc), `ip route add ${ip} dev ${name}`);
};

const addPeering = (a, b) => {
  cable(router(a), peerDevice(b), router(b), peerDevice(a));
  [[a, b], [b, a]].forEach(([from, to]) => inside(router(from), `ip addr add ${VPCS[from].peerIp}/32 dev ${peerDevice(to)}`));
};

// 엔드포인트와 서비스를 잇는 선이다. 두 VPC의 라우팅 테이블은 지나지 않는다.
const addPrivateLink = async (endpoint, provider, net, target) => {
  cable(endpoint, 'private', provider, 'private');
  inside(endpoint, `ip addr add ${net}.1/30 dev private`);
  inside(provider, `ip addr add ${net}.2/30 dev private`);
  if (target) await start(provider, ['relay.mjs', `${net}.2`, '81', target, '80']);
  await start(endpoint, ['relay.mjs', HOSTS[endpoint].ip, '80', `${net}.2`, target ? '81' : '80']);
};

const addSecretService = async () => {
  run('ip netns add secret');
  for (const [vpc, { natIp }] of Object.entries(VPCS).filter(([, v]) => v.natIp)) {
    const ns = router(vpc);
    cable(ns, 'internet', 'secret', vpc);
    inside(ns, `ip addr add ${natIp}/32 dev internet`);
    inside(ns, `ip route add ${SECRET.publicIp} dev internet`);
    inside(ns, `iptables -t nat -A POSTROUTING -o internet -j SNAT --to-source ${natIp}`);
    inside('secret', `ip route add ${natIp} dev ${vpc}`);
  }
  inside('secret', 'ip link set lo up');
  inside('secret', `ip addr add ${SECRET.publicIp}/32 dev lo`);
};

export const build = async () => {
  Object.keys(VPCS).forEach(addVpc);
  Object.entries(HOSTS).forEach(addHost);
  addPeering('shop', 'stock');
  addPeering('shop', 'point');
  await addSecretService();
  await start('secret', ['server.mjs', '비밀 저장소']);
  await Promise.all(Object.entries(HOSTS).filter(([, h]) => h.serves).map(([ns, h]) => start(ns, ['server.mjs', h.serves])));
  await addPrivateLink('point-vpce', 'point-nlb', '169.254.9', HOSTS['point-api'].ip);
  await addPrivateLink('secret-vpce', 'secret', '169.254.8');
};

export const setPeering = (a, b, sides) => {
  [[a, b], [b, a]].forEach(([from, to]) => inside(router(from), `sh -c "ip route flush dev ${peerDevice(to)}"`));
  peeringRoutes(a, b, sides).forEach(({ ns, command }) => inside(ns, command));
};

let resolvers = [];

const startResolver = async (vpc, dns) => {
  const args = ['--no-daemon', '--no-resolv', '--no-hosts', '--user=root', `--listen-address=${RESOLVER}`, '--bind-interfaces', `--address=/${SECRET.name}/${answerFor(vpc, dns)}`];
  const child = spawn('ip', ['netns', 'exec', router(vpc), 'dnsmasq', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  await once(child.stderr, 'data');
  return child;
};

export const setNames = async (dns) => {
  await Promise.all(resolvers.map((child) => { child.kill(); return once(child, 'exit'); }));
  resolvers = await Promise.all(['shop', 'stock'].map((vpc) => startResolver(vpc, dns)));
};

export const setEndpointAccess = (allowed) => endpointRules(allowed).forEach((command) => inside('secret-vpce', command));

export const call = (from, to) => JSON.parse(inside(from, `node client.mjs ${to} ${RESOLVER}`));
