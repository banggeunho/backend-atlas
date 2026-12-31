// .heapsnapshot 파일을 읽어 이름마다 새로 생긴 객체를 세고, 붙잡힌 크기와 붙잡는 길을 구한다.
import { readFile } from 'node:fs/promises';

export const parse = (raw) => {
  const { nodes, edges, strings, snapshot: { meta } } = raw;
  const [nf, ef] = [meta.node_fields, meta.edge_fields];
  const [types, edgeTypes] = [meta.node_types[0], meta.edge_types[0]];
  const at = (field, base) => nodes[base + nf.indexOf(field)];
  const count = nodes.length / nf.length;
  const firstEdge = new Uint32Array(count + 1);
  const ids = new Map();
  for (let i = 0; i < count; i += 1) {
    firstEdge[i + 1] = firstEdge[i] + at('edge_count', i * nf.length);
    ids.set(at('id', i * nf.length), i);
  }
  const node = (i) => ({
    id: at('id', i * nf.length), type: types[at('type', i * nf.length)],
    name: strings[at('name', i * nf.length)], size: at('self_size', i * nf.length),
  });
  const edge = (e) => {
    const base = e * ef.length;
    const type = edgeTypes[edges[base]];
    const named = type !== 'element' && type !== 'hidden';
    return { type, name: named ? strings[edges[base + 1]] : `[${edges[base + 1]}]`, to: edges[base + 2] / nf.length };
  };
  return { count, ids, firstEdge, node, edge };
};
export const read = async (file) => parse(JSON.parse(await readFile(file, 'utf8')));

const KEPT_TYPES = new Set(['object', 'closure', 'array', 'string', 'concatenated string']);
const label = ({ type, name }) => (type.includes('string') ? '(string)' : type === 'closure' ? `${name}()` : name);

// 앞 스냅샷에 없던 번호를 가진 객체만 이름으로 묶는다
export const newObjects = (before, after) => {
  const groups = new Map();
  for (const [id, i] of after.ids) {
    const node = after.node(i);
    if (before.ids.has(id) || !KEPT_TYPES.has(node.type)) continue;
    const group = groups.get(label(node)) ?? { name: label(node), count: 0, size: 0, sample: i };
    group.count += 1;
    group.size += node.size;
    groups.set(label(node), group);
  }
  return [...groups.values()].sort((a, b) => b.size - a.size);
};

// 루트에서 따라갈 수 있는 객체. skip에 넣은 객체는 지나가지 않는다.
const walk = (heap, skip = -1) => {
  const parents = new Int32Array(heap.count).fill(-1);
  const names = new Map();
  const line = [0];
  parents[0] = 0;
  for (let head = 0; head < line.length; head += 1) {
    const from = line[head];
    for (let e = heap.firstEdge[from]; e < heap.firstEdge[from + 1]; e += 1) {
      const { type, name, to } = heap.edge(e);
      const weak = type === 'weak' || (type === 'shortcut' && from !== 0);
      if (weak || to === skip || parents[to] !== -1) continue;
      parents[to] = from;
      names.set(to, name);
      line.push(to);
    }
  }
  return { parents, names, line };
};
const total = (heap, line) => line.reduce((sum, i) => sum + heap.node(i).size, 0);

export const retainedSize = (heap, target) => total(heap, walk(heap).line) - total(heap, walk(heap, target).line);

export const pathTo = (heap, target) => {
  const { parents, names } = walk(heap);
  const path = [];
  for (let i = target; i !== 0; i = parents[i]) path.unshift(`${names.get(i)}: ${heap.node(i).name.slice(0, 60)}`);
  return path;
};
export const findAll = (heap, test) => {
  const found = [];
  for (const i of heap.ids.values()) if (test(heap.node(i))) found.push(i);
  return found;
};
