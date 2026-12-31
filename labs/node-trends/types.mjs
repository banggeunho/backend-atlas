import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFolder, runNode } from './run-node.mjs';

const FEE = `const withFee = (total: number): number => total + 3000;\n`;

const FILES = {
  'package.json': '{ "type": "module" }',
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      noEmit: true, target: 'esnext', module: 'nodenext', types: ['node'], paths: { '@/*': ['./*'] },
      allowImportingTsExtensions: true, erasableSyntaxOnly: true, verbatimModuleSyntax: true,
    },
    include: ['*.ts'],
  }),
  'order.ts': 'export interface Order { id: number }\nexport const newOrder = (id: number): Order => ({ id });\n',
  'annotation.ts': `${FEE}console.log(withFee(30000));\nexport {};\n`,
  'wrong-type.ts': `${FEE}const row = JSON.parse('{"total":"30000"}') as { total: string };\nconsole.log(withFee(row.total));\nexport {};\n`,
  'claimed-number.ts': `${FEE}const row = JSON.parse('{"total":"30000"}') as { total: number };\nconsole.log(withFee(row.total));\nexport {};\n`,
  'load-later.ts': `console.log('서버가 뜸');\nawait import('./enum.ts').catch(({ code }) => console.log(code));\n`,
  'enum.ts': `enum Status { Paid = 'PAID' }\nconsole.log(Status.Paid);\nexport {};\n`,
  'parameter-property.ts':
    'class Orders { constructor(private rate: number) {} fee() { return this.rate; } }\nconsole.log(new Orders(3000).fee());\nexport {};\n',
  'decorator.ts': 'const Injectable = (target: Function, context: unknown): void => {};\n@Injectable\nclass Orders {}\nconsole.log(Orders.name);\nexport {};\n',
  'import-type.ts': `import { newOrder, type Order } from './order.ts';\nconst order: Order = newOrder(1);\nconsole.log(order.id);\n`,
  'import-without-type.ts': `import { newOrder, Order } from './order.ts';\nconst order: Order = newOrder(1);\nconsole.log(order.id);\n`,
  'no-extension.ts': `import { newOrder } from './order';\nconsole.log(newOrder(1).id);\n`,
  'path-alias.ts': `import { newOrder } from '@/order.ts';\nconsole.log(newOrder(1).id);\n`,
  'in-package.ts': `import { rate } from 'shared-rate';\nconsole.log(rate);\n`,
  'node_modules/shared-rate/package.json': '{ "name": "shared-rate", "type": "module", "exports": "./index.ts" }',
  'node_modules/shared-rate/index.ts': 'export const rate: number = 3000;\n',
  'wrong-type.test.ts': `import test from 'node:test';\nconst count: number = 'three';\ntest('형식이 틀려도 실행된다', () => {});\n`,
};

export const CASES = Object.keys(FILES).filter((name) => /^[a-z-]+\.ts$/.test(name) && name !== 'order.ts');

// 본문에 실은 테스트도 같은 설정으로 타입을 검사한다.
const SAMPLES = ['remind.ts', 'notice.test.ts'];
const readSamples = () => Object.fromEntries(SAMPLES.map((name) => [name, readFileSync(join(import.meta.dirname, name), 'utf8')]));

export const makeTypes = () => makeFolder({ ...FILES, ...readSamples() });
export const makeWithoutModuleType = () => makeFolder({ ...FILES, 'package.json': '{}' });
export const runCase = (folder, name) => runNode(folder, [name]);
export const runTestFile = (folder) => runNode(folder, ['--test', 'wrong-type.test.ts'], { NODE_TEST_CONTEXT: undefined });

export const checkTypes = (folder, compiler) => {
  const { error, stdout } = spawnSync(join(compiler, 'node_modules/.bin/tsc'), ['-p', folder, '--pretty', 'false', '--typeRoots', join(compiler, 'node_modules/@types')], { encoding: 'utf8', timeout: 60_000 });
  if (error) throw error;
  return stdout.trim().split('\n');
};

if (import.meta.main) {
  const folder = makeTypes();
  CASES.forEach((name) => {
    const { output, error } = runCase(folder, name);
    console.log([name, error ?? `실행됨 ${output}`].join('\t'));
  });
  console.log(`테스트 파일\t${runTestFile(folder).ok ? '통과' : '실패'}`);
  if (process.env.TSC) {
    console.log(checkTypes(folder, process.env.TSC).join('\n'));
    console.log(`== "type": "module"이 없을 때\n${checkTypes(makeWithoutModuleType(), process.env.TSC).join('\n')}`);
  }
}
