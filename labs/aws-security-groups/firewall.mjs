// 필터마다 서브넷 경계에 넣을 iptables 규칙을 만든다. 실행은 하지 않는다.
export const APP = '10.0.10.10';
export const STOCK = '10.0.30.10';
export const PORT = 8081;

const request = `-s ${APP} -d ${STOCK} -p tcp --dport ${PORT}`;
const accept = (match) => `-A FORWARD ${match} -j ACCEPT`;

// 허용한 연결을 기억하므로 응답용 규칙이 없다.
export const stateful = (ports = [PORT]) => [
  accept('-m conntrack --ctstate ESTABLISHED'),
  ...ports.map((port) => accept(`-s ${APP} -d ${STOCK} -p tcp --dport ${port} -m conntrack --ctstate NEW`)),
];

// 패킷마다 따로 본다. 응답은 목적지 포트가 responsePorts 안에 있어야 나간다.
export const stateless = (responsePorts) => [
  accept(request),
  accept(`-s ${STOCK} -d ${APP} -p tcp --dport ${responsePorts}`),
];

export const DENY = `-I FORWARD ${request} -j DROP`;

export const toCommands = (rules) => ['-F FORWARD', '-P FORWARD DROP', ...rules].map((rule) => `iptables ${rule}`);

// 클라이언트의 출발 포트가 clientPort인 연결의 SYN(요청)과 SYN+ACK(응답)를 센다. 막지 않는다.
// 포트로 가리지 않으면 앞에서 막힌 연결의 재전송까지 세어진다.
export const countRequest = (clientPort) => `iptables -A INPUT -p tcp --sport ${clientPort} --tcp-flags SYN,ACK SYN`;
export const countResponse = (clientPort) => `iptables -A INPUT -p tcp --dport ${clientPort} --tcp-flags SYN,ACK SYN,ACK`;

export const countedPackets = (listing) => Number(listing.trim().split('\n')[2].trim().split(/\s+/)[0]);
