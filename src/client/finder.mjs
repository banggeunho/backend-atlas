import { findIn } from './find.mjs';
import { isBlank } from './technique-search.mjs';

const make = (tag, text, children = []) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  el.append(...children);
  return el;
};

const drawEntry = (root) => (entry) => {
  const link = make('a', '', [make('strong', entry.title), make('span', entry.about)]);
  link.href = root + entry.href;
  return make('li', '', [link]);
};

const drawGroup = (root) => ({ kind, total, entries }) =>
  make('section', '', [make('h2', `${kind} ${total}개`), make('ul', '', entries.map(drawEntry(root)))]);

export const mountFinder = (dialog, openers) => {
  const { root } = dialog.dataset;
  const input = dialog.querySelector('input');
  const found = dialog.querySelector('[data-found]');
  let loading;

  const load = () => (loading ??= fetch(`${root}search.json`).then((r) => r.json()).catch(() => { loading = undefined; return null; }));

  const show = async () => {
    const entries = await load();
    if (!entries) return found.replaceChildren(make('p', '찾기 자료를 받지 못했습니다. 연결을 확인하고 다시 입력해 보세요.'));
    const groups = findIn(entries, input.value);
    if (groups.length) return found.replaceChildren(...groups.map(drawGroup(root)));
    found.replaceChildren(make('p', isBlank(input.value) ? '겪는 증상을 그대로 적어도 됩니다.' : '맞는 글이 없습니다. 더 짧은 낱말로 찾아보세요.'));
  };

  const open = () => {
    dialog.showModal();
    input.select();
    show();
  };

  input.addEventListener('input', show);
  dialog.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    found.querySelector('a')?.click();
  });
  dialog.querySelector('button').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('a')) dialog.close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || dialog.open || event.target.matches('input, textarea')) return;
    event.preventDefault();
    open();
  });
  openers.forEach((b) => { b.hidden = false; b.addEventListener('click', open); });
};
