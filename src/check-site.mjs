import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brokenLinks } from './site-links.mjs';

const LIMIT = 1_000_000_000; // GitHub Pages가 허용하는 사이트 크기
const root = process.argv[2];
const files = readdirSync(root, { recursive: true }).filter((f) => statSync(join(root, f)).isFile());
const pages = Object.fromEntries(files.filter((f) => f.endsWith('.html')).map((f) => [f, readFileSync(join(root, f), 'utf8')]));
const size = files.reduce((sum, f) => sum + statSync(join(root, f)).size, 0);
const problems = [...brokenLinks(pages, new Set(files)), ...(size < LIMIT ? [] : [`사이트가 ${size}바이트라 게시할 수 없음`])];

console.log(problems.length ? problems.slice(0, 50).join('\n') : `링크가 모두 이어짐, 사이트 ${Math.round(size / 1e6)}MB`);
process.exitCode = problems.length ? 1 : 0;
