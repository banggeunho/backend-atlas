import { isBlank, matches } from './technique-search.mjs';

// 목록을 그 자리에서 거른다. 맞는 항목이 없는 묶음은 숨긴다.
export const mountSearch = (root, { item, groups, wordsOf, say, onFilter = () => {} }) => {
  const search = root.querySelector('[data-search]');
  const input = search.querySelector('input');
  const result = root.querySelector('[data-result]');
  const boxes = [...root.querySelectorAll(groups)];
  const items = [...root.querySelectorAll(item)].map((el) => ({ el, words: wordsOf(el) }));

  const filter = () => {
    items.forEach(({ el, words }) => { el.hidden = !matches(words, input.value); });
    boxes.forEach((box) => { box.hidden = !box.querySelector(`${item}:not([hidden])`); });
    const searching = !isBlank(input.value);
    result.textContent = say(items.filter(({ el }) => !el.hidden).length, searching);
    onFilter(searching);
  };

  // 검색으로 숨긴 항목을 가리키는 링크도 열리도록, 이동하기 전에 검색을 비운다.
  const reveal = (hash) => {
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    if (target.closest('[hidden]')) input.value = '';
    filter();
    if (target.matches('details')) target.open = true;
    target.scrollIntoView();
  };

  input.addEventListener('input', filter);
  root.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', () => reveal(a.hash)));
  window.addEventListener('hashchange', () => reveal(location.hash));
  search.hidden = false;
  filter();
  reveal(location.hash);
};
