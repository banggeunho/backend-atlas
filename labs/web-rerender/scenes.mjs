// 글자 하나를 칠 때 상품 줄이 몇 번 그려지는지, 이름(key)에 따라 줄의 메모가 어디로 가는지 진짜 Chrome으로 센다.
import { setTimeout as sleep } from 'node:timers/promises';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withBrowser } from '../web-common/browser.mjs';
import { makeSite } from '../web-common/site.mjs';

const book = openChapter('web/04-rerender');
const HEAD = "'use client';\nimport { memo, useState } from 'react';\nimport { goods, Row, tick } from '../row.js';\n";
const ROW = `export const goods = Array.from({ length: 100 }, (_, i) => ({ id: 'p' + i, name: '상품 ' + i }));
export const tick = () => { globalThis.drawn = (globalThis.drawn ?? 0) + 1; };
export function Row({ item }) { tick(); return <li>{item.name}</li>; }
`;
const list = 'function List({ onPick }) { return <ul>{goods.map((item) => <Row key={item.id} item={item} onPick={onPick} />)}</ul>; }\n';
const box = book.codeOf('검색칸만 따로');
const frame = book.codeOf('목록을 끼우는 틀');
const PLACES = {
  top: ['페이지에 둠', `${HEAD}${list}${book.codeOf('모두 한 컴포넌트에')}\n`],
  box: ['검색칸 안으로 내림', `${HEAD}${list}${box}\nexport default function Admin() { return <main><SearchBox /><List /></main>; }\n`],
  frame: ['페이지의 틀에 두고 목록은 children', `${HEAD}${list}${frame}\nexport default function Admin() { return <Frame><List /></Frame>; }\n`],
  memo: ['페이지에 두고 목록에 memo', `${HEAD}${list}const Kept = memo(List);\n${book.codeOf('모두 한 컴포넌트에').replace('<List />', '<Kept />')}\n`],
  broken: ['memo, 그런데 함수를 새로 넘김', `${HEAD}${list}const Kept = memo(List);\n${book.codeOf('모두 한 컴포넌트에').replace('<List />', '<Kept onPick={() => {}} />')}\n`],
};
const typing = (selector, text) => `(() => { const box = document.querySelector('${selector}'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, '${text}'); box.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const serve = async (name, files, work) => {
  const site = makeSite(name, files);
  try {
    await site.build();
    const running = await site.start();
    try { return await work(running.url); } finally { await running.stop(); await sleep(50); }
  } finally { site.clean(); }
};
const drawnOf = (url, path) => withBrowser(async ({ open, run }) => {
  await open(`${url}/${path}`, 900);
  await run('globalThis.drawn = 0');
  await run(typing('input', '컵'), 300);
  return [await run("document.querySelector('input').value"), await run('globalThis.drawn')];
});
export const T1 = () => serve('rerender', { 'app/row.js': ROW, ...Object.fromEntries(Object.entries(PLACES).map(([path, [, code]]) => [`app/${path}/page.js`, code])) }, async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(PLACES)) {
    const [typed, drawn] = await drawnOf(url, path);
    if (typed !== '컵') throw new Error(`글자가 들어가지 않음: ${path}`);
    rows.push([label, `${drawn}번`]);
  }
  return rows;
});

const KEYS = { index: ['줄의 순서', 'index'], id: ['상품의 번호', 'item.id'], fresh: ['그릴 때마다 새 이름', '(globalThis.serial = (globalThis.serial ?? 0) + 1)'] };
const memoPage = (key) => `'use client';
import { useState } from 'react';
${book.codeOf('메모가 있는 줄')}
export default function Admin() {
  const [items, setItems] = useState([{ id: 'a', name: '머그컵' }, { id: 'b', name: '접시' }]);
  return <main><button onClick={() => setItems([{ id: 'n', name: '새 상품' }, ...items])}>추가</button><ul>{items.map((item, index) => <Row key={${key}} item={item} />)}</ul></main>;
}
`;
const NOTES = "JSON.stringify([...document.querySelectorAll('li')].map((row) => [row.querySelector('b').innerText, row.querySelector('input').value]))";
const noteOf = (url, path) => withBrowser(async ({ open, run }) => {
  await open(`${url}/${path}`, 900);
  await run(typing('input', '할인'), 200);
  await run("document.querySelector('button').click()", 300);
  return JSON.parse(await run(NOTES)).find(([, note]) => note === '할인')?.[0] ?? '사라짐';
});
export const T2 = () => serve('keys', Object.fromEntries(Object.entries(KEYS).map(([path, [, key]]) => [`app/${path}/page.js`, memoPage(key)])), async (url) => {
  const rows = [];
  for (const [path, [label]] of Object.entries(KEYS)) rows.push([label, await noteOf(url, path)]);
  return rows;
});
