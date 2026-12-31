import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { BOTH_ORDERS, makeApp, runAudit, runBoth, runLimited } from './permission.mjs';
import { load, makeModules } from './require-esm.mjs';
import { readError } from './run-node.mjs';
import { startServer } from './see-permission.mjs';
import { makeTypes, runCase } from './types.mjs';

const IS_26 = process.versions.node.startsWith('26.');

test('오류 코드가 없으면 오류 줄을 읽는다', () => {
  assert.equal(readError("Error: x\n  code: 'ERR_ACCESS_DENIED'"), 'ERR_ACCESS_DENIED');
  assert.equal(readError('a.ts:1\nSyntaxError: Invalid or unexpected token'), 'SyntaxError: Invalid or unexpected token');
});

describe('타입 제거', () => {
  let folder;
  before(() => { folder = makeTypes(); });
  test('타입이 틀려도 실행되고 문자열이 이어 붙는다', () => assert.equal(runCase(folder, 'wrong-type.ts').output, '300003000'));
  test('코드를 만들어야 하는 문법은 실행 전에 실패한다', () => {
    ['enum.ts', 'parameter-property.ts'].forEach((name) => assert.equal(runCase(folder, name).error, 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX', name));
    assert.match(runCase(folder, 'decorator.ts').error, /SyntaxError/);
  });
  test('나중에 불러온 파일은 서버가 뜬 뒤 그때 실패한다', () =>
    assert.equal(runCase(folder, 'load-later.ts').output, '서버가 뜸\nERR_UNSUPPORTED_TYPESCRIPT_SYNTAX'));
  test('tsconfig.json에 적은 경로 별칭을 읽지 않는다', () =>
    assert.equal(runCase(folder, 'path-alias.ts').error, 'ERR_MODULE_NOT_FOUND'));
  test('node_modules 안의 .ts는 실행하지 않는다', () =>
    assert.equal(runCase(folder, 'in-package.ts').error, 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING'));
});

describe('require(esm)', () => {
  let folder;
  before(() => { folder = makeModules(); });
  test('최상위 await가 없으면 불러온다', () => assert.equal(load(folder, 'use-named.cjs').output, '3000'));
  test('패키지가 import에만 입구를 열어 두면 실패한다', () => {
    assert.equal(load(folder, 'use-for-both.cjs').output, '3000');
    assert.equal(load(folder, 'use-import-only.cjs').error, 'ERR_PACKAGE_PATH_NOT_EXPORTED');
  });
  test('안쪽 모듈에 있어도 실패하고 import()로는 된다', () => {
    assert.equal(load(folder, 'use-deep.cjs').error, 'ERR_REQUIRE_ASYNC_MODULE');
    assert.equal(load(folder, 'use-import.cjs').output, '3000');
  });
});

describe('권한 모델', () => {
  let folder;
  let server;
  before(async () => { folder = makeApp(); server = await startServer(); });
  after(() => server.stop());
  test('폴더 밖 읽기, 쓰기, 자식 프로세스, 워커를 막는다', () =>
    ['read-outside', 'write', 'spawn', 'worker'].forEach((name) =>
      assert.equal(runLimited(folder, `${name}.mjs`).error, 'ERR_ACCESS_DENIED', name)));
  test('환경 변수와, 폴더 안의 심볼릭 링크가 가리키는 파일은 읽힌다', () => {
    assert.equal(runLimited(folder, 'env.mjs').output, 'pw');
    assert.equal(runLimited(folder, 'read-link.mjs').output, 'outside');
  });
  test('26은 네트워크를 막고 24는 막지 않는다', () => {
    const result = runLimited(folder, 'connect.mjs', [], { PORT: server.port, HOST: '127.0.0.1' });
    assert.equal(result.error, IS_26 ? 'ERR_ACCESS_DENIED' : null);
  });
  test('26.15와 24.22는 감사 옵션을 함께 주면 순서와 상관없이 막지 않는다', () =>
    BOTH_ORDERS.forEach((order) => {
      assert.equal(runBoth(folder, order, 'read-outside.mjs').output, 'outside', order.join(' '));
      assert.ok(['write', 'spawn', 'worker'].every((name) => runBoth(folder, order, `${name}.mjs`).ok), order.join(' '));
    }));
  test('자식 Node.js는 권한을 이어받지만 부모가 더 넓게 줄 수 있다', () => {
    const allow = ['--allow-child-process'];
    assert.equal(runLimited(folder, 'spawn-node.mjs', allow).error, 'ERR_ACCESS_DENIED');
    assert.equal(runLimited(folder, 'spawn-wider.mjs', allow).output, 'outside');
  });
  test('감사 모드는 알리고 계속 실행한다', () =>
    assert.match(runAudit(folder).output, /^FileSystemRead \/tmp\/outside-secret\.txt\n계속 실행$/));
});
