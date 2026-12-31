// NestJS를 켜고 다섯 요청이 지나간 곳과 두 기록에 남은 것을 적는다.
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/05-pipeline');
const APP = `import 'reflect-metadata';
import { ArgumentsHost, BadRequestException, CanActivate, Catch, Controller, ExceptionFilter, ExecutionContext, Get, HttpException, Module, NestInterceptor, Param, PipeTransform, UnauthorizedException } from '@nestjs/common';
import type { CallHandler } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { tap } from 'rxjs';
import { LogInterceptor } from './log.interceptor.js';
import { access } from './access.js';
export const path: string[] = []; export const inside: string[] = []; export const outside: object[] = [];
class Guard implements CanActivate { canActivate(c: ExecutionContext) { path.push('가드'); if (!c.switchToHttp().getRequest().headers['x-user']) throw new UnauthorizedException(); return true; } }
class Trace implements NestInterceptor { intercept(_: ExecutionContext, next: CallHandler) { path.push('인터셉터'); return next.handle().pipe(tap(() => path.push('인터셉터'))); } }
class Digits implements PipeTransform { transform(v: string) { path.push('파이프'); if (!/^\\d+$/.test(v)) throw new BadRequestException(); return v; } }
@Catch() class Filter implements ExceptionFilter { catch(e: unknown, host: ArgumentsHost) { path.push('필터'); const status = e instanceof HttpException ? e.getStatus() : 500; host.switchToHttp().getResponse().status(status).json({ status }); } }
@Controller() class Api { @Get('/orders/:id') one(@Param('id', new Digits()) id: string) { path.push('처리기'); if (id === '500') throw new Error('버그'); return { id }; } }
@Module({ controllers: [Api] }) class App {}
export const start = async () => {
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  app.use(access((line: object) => outside.push(line)));
  app.use((_: unknown, __: unknown, next: () => void) => { path.push('미들웨어'); next(); });
  app.useGlobalGuards(new Guard()); app.useGlobalInterceptors(new LogInterceptor((line: string) => inside.push(line)), new Trace()); app.useGlobalFilters(new Filter());
  await app.listen(0, '127.0.0.1');
  return { url: await app.getUrl(), path, inside, outside, close: () => app.close() };
};`;
export async function open() {
  const built = compile({ ...filesOf(book.codeOf('인터셉터에 둔 기록')), ...filesOf(book.codeOf('가장 바깥에 둔 기록')), 'app.ts': APP });
  if (built.errors.length) throw new Error(built.errors.join('\n'));
  const app = await (await built.load('app.js')).start();
  return { ...app, close: async () => { await app.close(); built.clean(); } };
}
const settle = () => new Promise((done) => { setTimeout(done, 20); });
export const ASKS = [['맞는 요청', '/orders/1', true], ['로그인 안 함', '/orders/1', false], ['번호가 글자', '/orders/a', true], ['처리기의 버그', '/orders/500', true], ['없는 주소', '/nothing', true]];
export async function walk() {
  const app = await open();
  const rows = [];
  for (const [label, url, login] of ASKS) {
    const [a, b] = [app.inside.length, app.outside.length];
    app.path.length = 0;
    const res = await fetch(app.url + url, { headers: login ? { 'x-user': 'kim' } : {} });
    await res.text(); await settle();
    rows.push({ label, path: [...app.path], status: res.status, inside: app.inside.length - a, outside: app.outside.slice(b) });
  }
  await app.close();
  return rows;
}
export const T1 = async () => (await walk()).map(({ label, path, status }) => [label, path.join(' → '), status]);
export const T2 = async () => (await walk()).map(({ label, inside, outside }) => [label, inside ? '남음' : '없음', outside.length ? '남음' : '없음']);
