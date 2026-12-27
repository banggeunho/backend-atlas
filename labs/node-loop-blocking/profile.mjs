import { setTimeout as pause } from 'node:timers/promises';
import v8 from 'node:v8';
import { createCatalog } from './catalog.mjs';
import { whole } from './feed.mjs';

const catalog = createCatalog();
const US_PER_MS = 1e3;

function sendFeed() {
  return whole(catalog);
}

const handle = v8.startCpuProfile();
for (let i = 0; i < 10; i += 1) {
  sendFeed();
  await pause(50);
}
const profile = JSON.parse(handle.stop());

const self = new Map();
profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + profile.timeDeltas[i] / US_PER_MS));
const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
const totalOf = (node) => (self.get(node.id) ?? 0) + (node.children ?? []).reduce((sum, id) => sum + totalOf(nodes.get(id)), 0);
const print = (node, depth) => {
  const total = totalOf(node);
  if (total < 10) return;
  console.log(`${'  '.repeat(depth)}${node.callFrame.functionName || '(이름 없음)'}\t전체 ${total.toFixed(0)}ms\t자기 ${(self.get(node.id) ?? 0).toFixed(0)}ms`);
  (node.children ?? []).forEach((id) => print(nodes.get(id), depth + 1));
};
print(profile.nodes[0], 0);
