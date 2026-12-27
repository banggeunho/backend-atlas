// 사용: node client.mjs push <OCI 폴더> <태그> | pull <태그나 다이제스트> <OCI 폴더>
import { createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRegistry } from './registry.mjs';

const NAME = 'coupon-api';
const registry = createRegistry({ base: process.env.REGISTRY });
const blobPath = (dir, digest) => join(dir, 'blobs/sha256', digest.split(':')[1]);

const push = async (dir, tag) => {
  const [entry] = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')).manifests;
  const bytes = await readFile(blobPath(dir, entry.digest));
  const { config, layers } = JSON.parse(bytes);
  for (const { digest } of [config, ...layers]) await registry.pushBlob(NAME, digest, await openAsBlob(blobPath(dir, digest)));
  console.log(await registry.pushManifest(NAME, tag, bytes, entry.mediaType));
};

const pull = async (reference, dir) => {
  const { bytes, digest, body } = await registry.pullManifest(NAME, reference);
  await mkdir(join(dir, 'blobs/sha256'), { recursive: true });
  for (const part of [body.config, ...body.layers]) {
    await registry.pullBlob(NAME, part.digest, createWriteStream(blobPath(dir, part.digest)));
  }
  await writeFile(blobPath(dir, digest), bytes);
  await writeFile(join(dir, 'oci-layout'), JSON.stringify({ imageLayoutVersion: '1.0.0' }));
  const entry = { mediaType: body.mediaType, digest, size: bytes.length, annotations: { 'io.containerd.image.name': `docker.io/library/${process.env.LOAD_AS}` } };
  await writeFile(join(dir, 'index.json'), JSON.stringify({ schemaVersion: 2, manifests: [entry] }));
  console.log(digest);
};

const commands = { push, pull };
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) throw new Error('push나 pull만 쓸 수 있음');
await commands[command](...args);
