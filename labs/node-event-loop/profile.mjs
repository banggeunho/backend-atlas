import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// 나눈 방법마다 CPU 프로파일에서 발급 함수 위에 어떤 함수가 있는지 본다.
const pathTo = (nodes, name) => {
  const parents = new Map(nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node])));
  const names = [];
  let node = nodes.filter((n) => n.callFrame.functionName === name).sort((a, b) => b.hitCount - a.hitCount)[0];
  while (node) {
    names.unshift(node.callFrame.functionName || '(anonymous)');
    node = parents.get(node.id);
  }
  return names;
};

for (const name of ['nextTick', 'queueMicrotask', 'await', 'setImmediate', 'setTimeout']) {
  const folder = mkdtempSync('/tmp/profile-');
  const code = `import { SPLITS } from '/lab/split.mjs';
    const issue = () => { const until = performance.now() + 5; while (performance.now() < until); };
    setTimeout(() => SPLITS['${name}'](60, issue), 10);`;
  const child = spawnSync(process.execPath, ['--cpu-prof', `--cpu-prof-dir=${folder}`, '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20_000 });
  if (child.status !== 0) throw new Error(child.stderr);
  const [file] = readdirSync(folder);
  console.log(name, pathTo(JSON.parse(readFileSync(join(folder, file), 'utf8')).nodes, 'issue').join(' > '));
}
