// 사용: node compare.mjs <OCI 폴더> <OCI 폴더> : 두 이미지에서 달라진 부분을 적는다
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { digestOf } from './registry.mjs';

const read = async (dir, digest) => JSON.parse(await readFile(join(dir, 'blobs/sha256', digest.split(':')[1]), 'utf8'));

const open = async (dir) => {
  const { manifests: [entry] } = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
  const manifest = await read(dir, entry.digest);
  return { layers: manifest.layers.map((l) => l.digest), config: await read(dir, manifest.config.digest) };
};

const [a, b] = await Promise.all(process.argv.slice(2).map(open));
const same = a.layers.filter((digest) => b.layers.includes(digest)).length;
console.log(`# 레이어 ${a.layers.length}개 가운데 같은 것 ${same}개, 만든 시각 ${a.config.created} / ${b.config.created}`);

// tar의 512바이트 머리에서 이름, 크기, 수정 시각만 읽는다
const files = (tar, at = 0) => {
  const field = (from, to) => tar.toString('utf8', at + from, at + to).replace(/\0.*$/s, '').trim();
  if (at >= tar.length || !field(0, 100)) return [];
  const size = parseInt(field(124, 136), 8) || 0;
  const body = tar.subarray(at + 512, at + 512 + size);
  const file = { name: field(0, 100), mtime: parseInt(field(136, 148), 8), content: digestOf(body).slice(0, 19) };
  return [file, ...files(tar, at + 512 + Math.ceil(size / 512) * 512)];
};
const changed = async (dir, image, other) => {
  const digests = image.layers.filter((layer) => !other.layers.includes(layer));
  const layers = await Promise.all(digests.map((digest) => readFile(join(dir, 'blobs/sha256', digest.split(':')[1]))));
  return layers.flatMap((layer) => files(gunzipSync(layer)));
};
const [dirA, dirB] = process.argv.slice(2);
for (const [name, dir, image, other] of [['처음', dirA, a, b], ['다시', dirB, b, a]]) {
  for (const f of await changed(dir, image, other)) console.log(`#   ${name} ${f.name} 시각 ${f.mtime} 내용 ${f.content}`);
}
const keys = Object.keys({ ...a.config, ...b.config }).filter((key) => JSON.stringify(a.config[key]) !== JSON.stringify(b.config[key]));
console.log(`# 설정에서 다른 항목: ${keys.join(', ')}`);
