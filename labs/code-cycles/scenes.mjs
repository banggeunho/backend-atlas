// 서로 받는 두 서비스를 네 방법으로 고쳐 NestJS를 실제로 켠다. 모듈 방식 둘에서 모두 해 본다.
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/03-cycles');
const APP = `import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Orders } from './orders.js';
import { Coupons } from './coupons.js';
@Module({ providers: [Orders, Coupons] }) class App {}
export const start = async () => {
  const app = await NestFactory.createApplicationContext(App, { logger: false, abortOnError: false });
  return { orders: app.get(Orders), coupons: app.get(Coupons), close: () => app.close() };
};`;
const later = (files, wrap) => Object.fromEntries(Object.entries(files).map(([name, source]) => [name, source
  .replace('import { Injectable }', 'import { Injectable, Inject, forwardRef }')
  .replace(/private readonly (\w+): (\w+)/, (_, field, type) => `@Inject(forwardRef(() => ${type})) private readonly ${field}: ${wrap ? `Later<${type}>` : type}`)
  .replace('@Injectable()', `${wrap ? 'type Later<T> = T;\n' : ''}@Injectable()`)]));

export const cycle = () => filesOf(book.codeOf('서로 받는 두 서비스'));
export const oneWay = () => filesOf(book.codeOf('한쪽만 아는 두 서비스'));

export async function boot(files, type, work = () => {}) {
  const built = compile({ 'app.ts': APP, ...files }, {}, type);
  try {
    const app = await (await built.load('app.js')).start();
    const result = work(app);
    await app.close();
    return { up: true, result, types: built.errors };
  } catch (error) {
    return { up: false, name: error.name, message: error.message, types: built.errors };
  } finally { built.clean(); }
}
const said = ({ up, name, types }) => {
  if (types.length) throw new Error(types.join('\n'));
  if (up) return '켜짐';
  return name === 'ReferenceError' ? '파일을 읽다 멈춤' : '부품을 찾다 멈춤';
};
export async function T1() {
  const ways = [['서로 받음', cycle()], ['forwardRef만 붙임', later(cycle(), false)], ['받는 형도 감쌈', later(cycle(), true)], ['한쪽만 알게 고침', oneWay()]];
  const rows = [];
  for (const [label, files] of ways) rows.push([label, said(await boot(files, 'module')), said(await boot(files, 'commonjs'))]);
  return rows;
}
