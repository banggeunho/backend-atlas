import { makeFolder, runNode } from './run-node.mjs';

const FILES = {
  'package.json': '{ "type": "commonjs" }',
  'named.mjs': 'export const rate = 3000;\n',
  'default.mjs': 'export default function fee() { return 3000; }\n',
  'function.mjs': `export default function fee() { return 3000; }\nexport { fee as 'module.exports' };\n`,
  'waiting.mjs': 'const rate = await Promise.resolve(3000);\nexport { rate };\n',
  'deep.mjs': `export { rate } from './waiting.mjs';\n`,
  'use-named.cjs': `console.log(require('./named.mjs').rate);\n`,
  'use-default.cjs': `const fee = require('./default.mjs');\nconsole.log(typeof fee, typeof fee.default);\n`,
  'use-function.cjs': `console.log(typeof require('./function.mjs'));\n`,
  'use-waiting.cjs': `require('./waiting.mjs');\n`,
  'use-deep.cjs': `require('./deep.mjs');\n`,
  'use-import.cjs': `import('./deep.mjs').then(({ rate }) => console.log(rate));\n`,
  'node_modules/import-only/package.json': '{ "type": "module", "exports": { "import": "./index.js" } }',
  'node_modules/import-only/index.js': 'export const rate = 3000;\n',
  'node_modules/for-both/package.json': '{ "type": "module", "exports": "./index.js" }',
  'node_modules/for-both/index.js': 'export const rate = 3000;\n',
  'use-import-only.cjs': `console.log(require('import-only').rate);\n`,
  'use-for-both.cjs': `console.log(require('for-both').rate);\n`,
  'use-named-off.cjs': `require('./named.mjs');\n`,
};

export const makeModules = () => makeFolder(FILES);
export const load = (folder, name, flags = []) => runNode(folder, [...flags, name]);

if (import.meta.main) {
  const folder = makeModules();
  ['use-named.cjs', 'use-default.cjs', 'use-function.cjs', 'use-waiting.cjs', 'use-deep.cjs', 'use-import.cjs', 'use-import-only.cjs', 'use-for-both.cjs'].forEach((name) => {
    const { output, error } = load(folder, name);
    console.log([name, error ?? `실행됨 ${output}`].join('\t'));
  });
  console.log(`막았을 때\t${load(folder, 'use-named-off.cjs', ['--no-require-module']).error}`);
}
