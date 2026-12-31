// 요청 범위 서비스와 요청의 값만 나르는 서비스를 NestJS로 켜고, 만든 객체와 섞인 이름을 센다.
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/04-scope');
const COUNT = `export const made: Record<string, number> = {};
export const count = (name: string) => { made[name] = (made[name] ?? 0) + 1; };`;
const FIELD = `import { Injectable } from '@nestjs/common';
@Injectable() export class Who { user = ''; }`;
const APP = (use) => `import 'reflect-metadata';
import { setTimeout as wait } from 'node:timers/promises';
import { Controller, Get, Injectable, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { count, made } from './count.js';
import { Who as Base } from './who.js';
@Injectable() class Prices { constructor() { count('가격'); } }
@Injectable() class Orders { constructor(readonly who: Base, readonly prices: Prices) { count('주문'); } }
@Controller() class Api {
  constructor(readonly orders: Orders) { count('처리기'); }
  @Get('/me/:ms') async me(@Param('ms') ms: string) { await wait(Number(ms)); return this.orders.who.user; }
}
@Module({ controllers: [Api], providers: [Base, Prices, Orders] }) class App {}
export const start = async () => {
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  ${{ field: "const who: any = app.get(Base); app.use((req: any, res: any, next: any) => { who.user = req.headers['x-user']; next(); });", als: "const who: any = app.get(Base); app.use((req: any, res: any, next: any) => who.run(req.headers['x-user'], next));", request: '' }[use]}
  await app.listen(0, '127.0.0.1');
  return { url: await app.getUrl(), made, close: () => app.close() };
};`;
const sources = { field: () => FIELD, request: () => filesOf(book.codeOf('요청마다 만드는 서비스'))['who.ts'], als: () => filesOf(book.codeOf('요청의 값만 나르는 서비스'))['who.ts'] };

export async function open(use) {
  const built = compile({ 'count.ts': COUNT, 'who.ts': sources[use](), 'app.ts': APP(use) });
  if (built.errors.length) throw new Error(built.errors.join('\n'));
  const app = await (await built.load('app.js')).start();
  const ask = async (user, ms = 0) => (await fetch(`${app.url}/me/${ms}`, { headers: { 'x-user': user } })).text();
  return { ...app, ask, close: async () => { await app.close(); built.clean(); } };
}
const WAYS = ['request', 'als'];
export async function T1() {
  const seen = [];
  for (const use of WAYS) {
    const app = await open(use);
    for (let i = 0; i < 100; i += 1) await app.ask(`u${i}`);
    seen.push({ ...app.made });
    await app.close();
  }
  return ['처리기', '주문', '가격'].map((name) => [name, ...seen.map((made) => `${made[name]}개`)]);
}
export async function T2() {
  const rows = [];
  for (const [use, label] of [['field', '서비스의 칸에 적음'], ['request', '요청마다 새로 만듦'], ['als', '요청의 값만 나름']]) {
    const app = await open(use);
    const users = Array.from({ length: 20 }, (_, i) => `u${i}`);
    const got = await Promise.all(users.map((user) => app.ask(user, 200)));
    rows.push([label, got.some((name, i) => name !== users[i]) ? '섞임' : '맞음']);
    await app.close();
  }
  return rows;
}
