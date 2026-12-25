import { execFileSync } from 'node:child_process';

// 컨테이너 하나 안에 네트워크 네임스페이스로 서버와 라우터를 나눈다.
//   shop 10.0.1.10 ─ router(10.0.1.1, 10.0.2.1) ─ pay 10.0.2.10
//   other(10.0.1.254, 10.0.2.254)는 두 서브넷에 붙어 있지만 전달하지 않는 게이트웨이다.
export const SHOP = '10.0.1.10';
export const PAY = '10.0.2.10';

const LINKS = [
  { ns: 'shop', dev: 'eth0', bridge: 'net1', address: SHOP },
  { ns: 'router', dev: 'eth1', bridge: 'net1', address: '10.0.1.1' },
  { ns: 'other', dev: 'eth1', bridge: 'net1', address: '10.0.1.254' },
  { ns: 'pay', dev: 'eth0', bridge: 'net2', address: PAY },
  { ns: 'router', dev: 'eth2', bridge: 'net2', address: '10.0.2.1' },
  { ns: 'other', dev: 'eth2', bridge: 'net2', address: '10.0.2.254' },
];

const sh = (command) => {
  const [file, ...args] = command.split(' ');
  return execFileSync(file, args, { encoding: 'utf8' }).trim();
};

export const inside = (ns) => ['ip', 'netns', 'exec', ns];
export const runIn = (ns, command) => sh([...inside(ns), command].join(' '));

const addLink = ({ ns, dev, bridge, address }, i) => {
  sh(`ip link add port${i} type veth peer name ${dev} netns ${ns}`);
  sh(`ip link set port${i} master ${bridge} up`);
  runIn(ns, `ip addr add ${address}/24 dev ${dev}`);
  runIn(ns, `ip link set ${dev} up`);
};

export const build = () => {
  ['net1', 'net2'].forEach((name) => sh(`ip link add ${name} type bridge`));
  ['net1', 'net2'].forEach((name) => sh(`ip link set ${name} up`));
  ['shop', 'router', 'other', 'pay'].forEach((ns) => sh(`ip netns add ${ns}`));
  LINKS.forEach(addLink);
  runIn('router', 'sysctl -qw net.ipv4.ip_forward=1');
  runIn('other', 'sysctl -qw net.ipv4.ip_forward=0');
  runIn('shop', 'sysctl -qw net.ipv4.tcp_syn_retries=2');
};

const flushRoutes = (ns, gateway) => {
  runIn(ns, 'ip route flush root 0/0 proto boot');
  runIn(ns, `ip route add default via ${gateway}`);
};

export const reset = () => {
  flushRoutes('shop', '10.0.1.1');
  flushRoutes('pay', '10.0.2.1');
  runIn('router', 'iptables -F FORWARD');
  runIn('router', 'iptables -t nat -F POSTROUTING');
};

export const nextHop = (ns, address) => runIn(ns, `ip route get ${address}`).match(/via (\S+)/)?.[1] ?? '직접';
