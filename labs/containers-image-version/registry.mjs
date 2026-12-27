// 이미지 저장소와 주고받는 최소한의 클라이언트 (OCI Distribution)
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const digestOf = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

const TYPES = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.oci.image.manifest.v1+json',
].join(', ');

const ok = async (response, what) => {
  if (!response.ok) throw new Error(`${what}: ${response.status} ${await response.text()}`);
  return response;
};

export const createRegistry = ({ base, request = fetch }) => {
  const call = async (path, options = {}) =>
    ok(await request(new URL(path, base), { signal: AbortSignal.timeout(20_000), ...options }), path);

  const pushBlob = async (name, digest, body) => {
    const start = await call(`/v2/${name}/blobs/uploads/`, { method: 'POST' });
    const place = new URL(start.headers.get('location'), base);
    place.searchParams.set('digest', digest);
    await call(place, { method: 'PUT', body, headers: { 'content-type': 'application/octet-stream' } });
  };

  const pushManifest = async (name, reference, bytes, type) => {
    const response = await call(`/v2/${name}/manifests/${reference}`, { method: 'PUT', body: bytes, headers: { 'content-type': type } });
    return response.headers.get('docker-content-digest');
  };

  const pullManifest = async (name, reference) => {
    const response = await call(`/v2/${name}/manifests/${reference}`, { headers: { accept: TYPES } });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { bytes, digest: digestOf(bytes), body: JSON.parse(bytes) };
  };

  // 레이어가 커서 메모리에 모으지 않고 흘려 보내며 해시를 계산한다
  const pullBlob = async (name, digest, destination) => {
    const response = await call(`/v2/${name}/blobs/${digest}`);
    const hash = createHash('sha256');
    const measure = async function* (source) {
      for await (const chunk of source) { hash.update(chunk); yield chunk; }
    };
    await pipeline(Readable.fromWeb(response.body), measure, destination);
    if (`sha256:${hash.digest('hex')}` !== digest) throw new Error(`내용이 다이제스트와 다름: ${digest}`);
  };

  return { pushBlob, pushManifest, pullManifest, pullBlob };
};
