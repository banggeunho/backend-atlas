// 캐시 서버 여러 대를 클러스터로 만들고 슬롯을 옮긴다. clusterSettings는 호스트에서, 나머지는 Node.js 컨테이너 안에서 쓴다.
import { lookup } from 'node:dns/promises';
import { createCluster } from 'redis';
import { connect, product, sleep, urlOf, waitUntil } from './client.mjs';

const SLOTS = 16_384;
const range = (n) => Array.from({ length: n }, (_, i) => i);

// Redis 8.12는 서버끼리 쓰는 포트에 인증이 없으면 뜨지 않는다. 외부와 끊긴 실험망이라서만 푼다.
export const clusterSettings = (name, more = {}) => ({
  'cluster-enabled': 'yes',
  dir: '/tmp', // 컨테이너가 읽기 전용이라 클러스터 설정 파일을 쓸 곳이 따로 필요하다.
  ...(name === 'redis' && { 'cluster-bus-port-protected-mode': 'no' }),
  ...more,
});

// 서버 번호는 1부터 센다. owners대가 슬롯을 똑같이 나눠 맡고, 나머지는 슬롯 없이 들어온다.
export const openCluster = async (count, { owners = count } = {}) => {
  const clients = await Promise.all(range(count).map((i) => connect({ url: urlOf(i + 1) })));
  const on = (index, ...args) => clients[index - 1].sendCommand(args.map(String));
  const addresses = await Promise.all(range(count).map(async (i) => (await lookup(`s${i + 1}`)).address));
  for (const i of range(owners)) await on(i + 1, 'CLUSTER', 'ADDSLOTSRANGE', Math.round((i * SLOTS) / owners), Math.round(((i + 1) * SLOTS) / owners) - 1);
  // 같은 번호로 시작하면 주인을 정하는 데 오래 걸리므로 서로 다른 번호를 준다.
  for (const i of range(count)) await on(i + 1, 'CLUSTER', 'SET-CONFIG-EPOCH', i + 1);
  for (const i of range(count - 1)) await on(1, 'CLUSTER', 'MEET', addresses[i + 1], 6379);
  const infoOf = async (index) => String(await on(index, 'CLUSTER', 'INFO'));
  const isReady = async (index) => { const info = await infoOf(index); return info.includes('cluster_state:ok') && info.includes(`cluster_known_nodes:${count}`); };
  await waitUntil(async () => (await Promise.all(range(count).map((i) => isReady(i + 1)))).every(Boolean), '클러스터가 준비됨', 30_000);
  const ids = await Promise.all(range(count).map((i) => on(i + 1, 'CLUSTER', 'MYID')));

  const slotOf = async (key) => Number(await on(1, 'CLUSTER', 'KEYSLOT', key));
  // 서버 index가 아는 슬롯의 주인
  const ownerOf = async (slot, index = 1) => {
    const found = (await on(index, 'CLUSTER', 'SLOTS')).find(([from, to]) => slot >= Number(from) && slot <= Number(to));
    return found ? ids.indexOf(String(found[2][2])) + 1 : 0;
  };
  const settled = (slot, to) => waitUntil(async () => (await Promise.all(range(count).map((i) => ownerOf(slot, i + 1)))).every((owner) => owner === to), '모두 새 주인을 앎', 30_000);

  // 예전 방식: 양쪽에 표시하고, 키를 하나씩 옮기고, 주인을 바꾼다.
  const legacy = {
    begin: async (slot, from, to) => {
      await on(to, 'CLUSTER', 'SETSLOT', slot, 'IMPORTING', ids[from - 1]);
      await on(from, 'CLUSTER', 'SETSLOT', slot, 'MIGRATING', ids[to - 1]);
    },
    move: (from, to, ...keys) => on(from, 'MIGRATE', addresses[to - 1], 6379, '', 0, 30_000, 'KEYS', ...keys),
    end: async (slot, from, to) => {
      for (const index of new Set([to, from, ...range(count).map((i) => i + 1)])) await on(index, 'CLUSTER', 'SETSLOT', slot, 'NODE', ids[to - 1]);
      await settled(slot, to);
    },
  };
  // 통째로 넘기기: 명령을 받는 서버가 두 제품에서 반대다.
  const handOver = async (slot, from, to) => {
    if (product === 'valkey') await on(from, 'CLUSTER', 'MIGRATESLOTS', 'SLOTSRANGE', slot, slot, 'NODE', ids[to - 1]);
    else await on(to, 'CLUSTER', 'MIGRATION', 'IMPORT', slot, slot);
    await settled(slot, to);
  };
  return { clients, addresses, ids, on, infoOf, slotOf, ownerOf, settled, legacy, handOver };
};

export const connectCluster = async (options = {}) => {
  const cluster = createCluster({ rootNodes: [{ url: urlOf(1) }, { url: urlOf(2) }], ...options });
  cluster.on('error', () => {});
  await cluster.connect();
  return cluster;
};
export { sleep };
