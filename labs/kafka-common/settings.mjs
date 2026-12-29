// 브로커의 설정과 메모리를 정하고 규칙을 확인한다. Docker 없이 시험할 수 있는 부분만 둔다.
export const APP = { image: 'node:24.22.2-alpine', node: '24.22.2', libc: 'musl' };
export const IMAGES = { native: 'apache/kafka-native:4.4.0', jvm: 'apache/kafka:4.4.0' };
export const DB_IMAGE = 'postgres:19.0-trixie';
export const MEMORY_LIMIT = 512;
export const PORTS = { plain: 9092, controller: 9093, bridge: 9094, replica: 9095 };
export const BRIDGE_BASE = 19090;
export const REPLICA_BASE = 19190;
export const APP_HOST = 'app';
const MAX_BROKERS = 3;

const defined = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

// 제품의 기본값이 아니다. 내부 토픽의 파티션(기본 50씩)과 컴팩션 버퍼(기본 128MiB)를 줄여 메모리를 아낀다.
const smallSettings = (count) => ({
  'offsets.topic.num.partitions': 1,
  'offsets.topic.replication.factor': count,
  'transaction.state.log.num.partitions': 1,
  'transaction.state.log.replication.factor': count,
  'transaction.state.log.min.isr': Math.min(count, 2),
  'share.coordinator.state.topic.num.partitions': 1,
  'share.coordinator.state.topic.replication.factor': count,
  'share.coordinator.state.topic.min.isr': Math.min(count, 2),
  'log.cleaner.dedupe.buffer.size': 2 * 1024 ** 2,
  'num.network.threads': 2,
  'num.io.threads': 2,
  'background.threads': 2,
  'group.initial.rebalance.delay.ms': 0,
  'auto.create.topics.enable': false,
});

// 리스너마다 [이름, 여는 포트, 남에게 알리는 주소]. 컨트롤러의 주소는 알리지 않는다.
// 복제 리스너의 주소를 앱 컨테이너로 알리면, 그 프록시를 막아 컨트롤러 통신은 둔 채 복제만 끊을 수 있다.
const listenerList = (host, index, { apart, replicaBridge }) => [
  ['PLAINTEXT', PORTS.plain, `${host}:${PORTS.plain}`],
  ['BRIDGE', PORTS.bridge, `127.0.0.1:${BRIDGE_BASE + index}`],
  ...(replicaBridge ? [['REPLICA', PORTS.replica, `${APP_HOST}:${REPLICA_BASE + index}`]] : []),
  ...(apart ? [] : [['CONTROLLER', PORTS.controller, null]]),
];
const listenersOf = (host, index, layout) => {
  const list = listenerList(host, index, layout);
  return {
    'listeners': list.map(([name, port]) => `${name}://:${port}`).join(','),
    'advertised.listeners': list.filter(([, , address]) => address).map(([name, , address]) => `${name}://${address}`).join(','),
    'listener.security.protocol.map': ['CONTROLLER', 'PLAINTEXT', 'BRIDGE', 'REPLICA'].map((name) => `${name}:PLAINTEXT`).join(','),
    'inter.broker.listener.name': layout.replicaBridge ? 'REPLICA' : 'PLAINTEXT',
    'controller.listener.names': 'CONTROLLER',
  };
};
const quorumOf = (count) => Array.from({ length: count }, (_, i) => `${i + 1}@b${i + 1}:${PORTS.controller}`).join(',');
export const CONTROLLER = { index: 100, host: 'c1' };

// 이미지는 KAFKA_로 시작하는 환경 변수를 설정으로 바꾼다. 점은 _, 밑줄은 __, 빼기는 ___가 된다.
export const envName = (setting) => `KAFKA_${setting.replaceAll('_', '__').replaceAll('-', '___').replaceAll('.', '_').toUpperCase()}`;
const heapEnv = { native: (heap) => ({ KAFKA_OPTS: `-Xmx${heap}m` }), jvm: (heap) => ({ KAFKA_HEAP_OPTS: `-Xmx${heap}m -Xms${heap}m` }) };

const settingsEnv = (settings) => Object.fromEntries(Object.entries(settings).map(([key, value]) => [envName(key), String(value)]));
const roleEnv = (index, roles, voters) => ({ KAFKA_NODE_ID: String(index), KAFKA_PROCESS_ROLES: roles, KAFKA_CONTROLLER_QUORUM_VOTERS: voters });
const onlyController = `${CONTROLLER.index}@${CONTROLLER.host}:${PORTS.controller}`;

export const brokerEnv = ({ kind, heap, index, count, settings, apart }) => ({
  ...(heap ? heapEnv[kind](heap) : {}),
  ...settingsEnv(settings),
  ...(apart ? roleEnv(index, 'broker', onlyController) : roleEnv(index, 'broker,controller', quorumOf(count))),
});
// 브로커가 컨트롤러를 겸하면 팔로워 둘을 망에서 뗄 때 컨트롤러의 과반도 사라져 ISR이 줄지 않는다. 그때 따로 둔다.
export const controllerEnv = ({ heap = 48, settings = {} }) => ({
  ...heapEnv.native(heap),
  ...settingsEnv({ 'listeners': `CONTROLLER://:${PORTS.controller}`, 'controller.listener.names': 'CONTROLLER', 'listener.security.protocol.map': 'CONTROLLER:PLAINTEXT', ...settings }),
  ...roleEnv(CONTROLLER.index, 'controller', onlyController),
});

const describeBroker = (shared, own, i, count, layout) => {
  const broker = { kind: 'native', memory: 256, ...shared, ...own };
  const [index, host] = [i + 1, `b${i + 1}`];
  // 값이 undefined인 설정은 넘기지 않으므로 제품의 기본값으로 돌아간다.
  const settings = defined({ ...smallSettings(count), ...listenersOf(host, index, layout), ...shared.settings, ...own.settings });
  return { ...broker, index, count, host, apart: layout.apart, settings, image: broker.image ?? IMAGES[broker.kind] };
};
// brokers: 대수, 또는 브로커마다의 설정을 담은 배열
export const describeBrokers = ({ brokers = 1, controller, replicaBridge = false, kind, memory, heap, image, settings }) => {
  const shared = defined({ kind, memory, heap, image, settings });
  const list = Array.isArray(brokers) ? brokers : Array.from({ length: brokers }, () => ({}));
  return list.map((own, i) => describeBroker(shared, own, i, list.length, { apart: Boolean(controller), replicaBridge }));
};

export const totalMemory = ({ appMemory, controller, db, tools }, brokers) =>
  [...brokers, controller, db, tools].reduce((sum, box) => sum + (box?.memory ?? 0), appMemory);
export const checkOptions = (lab, brokers) => {
  if (!/^node-kafka-[a-z0-9-]+$/.test(lab.name)) throw new Error(`컨테이너 이름은 node-kafka-로 시작해야 함: ${lab.name}`);
  if (brokers.length < 1 || brokers.length > MAX_BROKERS) throw new Error(`브로커는 1~${MAX_BROKERS}대여야 함: ${brokers.length}`);
  const unknown = brokers.find(({ kind }) => !IMAGES[kind]);
  if (unknown) throw new Error(`모르는 이미지: ${unknown.kind}`);
  const total = totalMemory(lab, brokers);
  if (total > MEMORY_LIMIT) throw new Error(`컨테이너의 메모리 합이 ${MEMORY_LIMIT}MiB를 넘음: ${total}MiB`);
};
