import { writeFileSync } from 'node:fs';
import { makeFolder, runNode } from './run-node.mjs';

// 폴더 밖의 파일. 권한은 앱 폴더에만 준다.
const SECRET = '/tmp/outside-secret.txt';
const show = (expression) => `console.log(${expression});\n`;

const FILES = {
  'package.json': '{ "type": "module" }',
  'read-inside.mjs': `import { readFileSync } from 'node:fs';\n${show("readFileSync('./package.json', 'utf8').length > 0")}`,
  'read-outside.mjs': `import { readFileSync } from 'node:fs';\n${show(`readFileSync('${SECRET}', 'utf8')`)}`,
  'read-link.mjs': `import { readFileSync } from 'node:fs';\n${show("readFileSync('./link.txt', 'utf8')")}`,
  'write.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync('./made.txt', 'x');\n${show("'씀'")}`,
  'spawn.mjs': `import { execFileSync } from 'node:child_process';\n${show(`execFileSync('cat', ['${SECRET}'], { encoding: 'utf8' })`)}`,
  'spawn-node.mjs': `import { execFileSync } from 'node:child_process';\n${show("execFileSync(process.execPath, ['read-outside.mjs'], { encoding: 'utf8', stdio: 'pipe' })")}`,
  'spawn-wider.mjs': `import { execFileSync } from 'node:child_process';\n${show("execFileSync(process.execPath, ['--permission', '--allow-fs-read=*', 'read-outside.mjs'], { encoding: 'utf8', stdio: 'pipe' })")}`,
  'worker.mjs': `import { Worker } from 'node:worker_threads';\nnew Worker('1', { eval: true });\n${show("'만듦'")}`,
  'worker-escape.mjs': `import { Worker } from 'node:worker_threads';\nnew Worker(\`console.log(require('node:fs').readFileSync('${SECRET}', 'utf8'))\`, { eval: true, execArgv: [] });\n`,
  'env.mjs': show('process.env.DB_PASSWORD'),
  'listen.mjs': `import { createServer } from 'node:net';\nconst server = createServer().listen(0, () => { console.log('열림'); server.close(); });\n`,
  'connect.mjs': `import { connect } from 'node:net';\nconst socket = connect(Number(process.env.PORT), process.env.HOST, () => { console.log('연결됨'); socket.destroy(); });\n`,
  'fetch.mjs': `try { const answer = await fetch(\`http://\${process.env.HOST}:\${process.env.PORT}/\`); console.log(answer.status); }\ncatch (error) { console.error(\`code: '\${error.cause?.code ?? error.code}'\`); process.exit(1); }\n`,
  'audit.mjs': `import { subscribe } from 'node:diagnostics_channel';\nimport { readFileSync } from 'node:fs';\nsubscribe('node:permission-model:fs', ({ permission, resource }) => console.log(permission, resource));\nreadFileSync('${SECRET}');\nconsole.log('계속 실행');\n`,
};

export const makeApp = () => {
  writeFileSync(SECRET, 'outside');
  return makeFolder(FILES, { 'link.txt': SECRET });
};

export const runLimited = (folder, name, flags = [], env = {}) =>
  runNode(folder, ['--permission', `--allow-fs-read=${folder}/`, ...flags, name], { DB_PASSWORD: 'pw', ...env });

export const runAudit = (folder) =>
  runNode(folder, ['--permission-audit', `--allow-fs-read=${folder}/`, 'audit.mjs']);

// 공식 문서는 함께 주면 막는다고 하지만 실제로는 막지 않는다. 순서를 바꿔 둘 다 본다.
export const BOTH_ORDERS = [['--permission', '--permission-audit'], ['--permission-audit', '--permission']];
export const runBoth = (folder, order, name) =>
  runNode(folder, [...order, `--allow-fs-read=${folder}/`, name]);
