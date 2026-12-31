import { reduce, start } from './player-state.mjs';
import { mountSearch } from './search-list.mjs';

const STEP_MS = 2600;

const setCurrent = (buttons, match) =>
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(match(b))));

const mountPlayer = (root) => {
  const views = [...root.querySelectorAll('[data-scenario-view]')];
  const picks = [...root.querySelectorAll('[data-pick]')];
  const caption = root.querySelector('[data-caption]');
  const position = root.querySelector('[data-position]');
  const toggle = root.querySelector('[data-action=toggle]');
  const captions = JSON.parse(root.dataset.captions);
  const lengths = Object.fromEntries(Object.entries(captions).map(([k, v]) => [k, v.length]));
  let state = start(lengths);
  let timer;

  const paintStep = (el) => {
    const step = Number(el.dataset.step);
    const until = Number(el.dataset.until ?? Infinity);
    el.classList.toggle('later', step > state.step || until < state.step);
    el.classList.toggle('now', step === state.step);
  };

  const paint = () => {
    views.forEach((v) => { v.hidden = v.dataset.scenarioView !== state.scenario; });
    views.filter((v) => !v.hidden).forEach((v) => v.querySelectorAll('[data-step]').forEach(paintStep));
    setCurrent(picks, (b) => b.dataset.pick === state.scenario);
    caption.innerHTML = captions[state.scenario][state.step - 1];
    position.textContent = `${state.step} / ${lengths[state.scenario]}`;
    toggle.textContent = state.playing ? '멈춤' : '재생';
  };

  const dispatch = (action, value) => {
    state = reduce(state, action, value);
    clearTimeout(timer);
    if (state.playing) timer = setTimeout(() => dispatch('tick'), STEP_MS);
    paint();
  };

  picks.forEach((b) => b.addEventListener('click', () => dispatch('select', b.dataset.pick)));
  root.querySelector('[data-action=prev]').addEventListener('click', () => dispatch('prev'));
  root.querySelector('[data-action=next]').addEventListener('click', () => dispatch('next'));
  toggle.addEventListener('click', () => dispatch(state.playing ? 'pause' : 'play'));
  paint();
};

const mountFigure = (root) => {
  const views = [...root.querySelectorAll('[data-state-view]')];
  const picks = [...root.querySelectorAll('[data-pick]')];
  const show = (id) => {
    views.forEach((v) => { v.hidden = v.dataset.stateView !== id; });
    setCurrent(picks, (b) => b.dataset.pick === id);
  };
  picks.forEach((b) => b.addEventListener('click', () => show(b.dataset.pick)));
};

const mountPredict = (root) => {
  const options = [...root.querySelectorAll('[data-option]')];
  const choose = (picked) => {
    options.forEach((o) => {
      o.classList.toggle('picked', o === picked);
      o.classList.toggle('answer', 'correct' in o.dataset);
      o.querySelector('.why').hidden = o !== picked && !('correct' in o.dataset);
    });
  };
  options.forEach((o) => o.querySelector('button').addEventListener('click', () => choose(o)));
};

// 고른 답의 판정과 가장 알맞은 답을 함께 보여 준다. 다른 답도 이어서 눌러 볼 수 있다.
const mountCase = (root, onAnswer) => {
  const choices = [...root.querySelectorAll('[data-choice]')];
  const reveal = (li) => {
    li.classList.add('opened');
    li.querySelector('.why').hidden = false;
  };
  const choose = (li) => {
    reveal(li);
    choices.filter((c) => c.dataset.choice === 'best').forEach(reveal);
    onAnswer(root);
  };
  choices.forEach((li) => li.querySelector('button').addEventListener('click', () => choose(li)));
};

const mountPractice = (root) => {
  const cases = [...root.querySelectorAll('[data-case]')];
  const answered = new Set();
  const onAnswer = (view) => {
    answered.add(view);
    root.querySelector('[data-rule]').hidden = answered.size < cases.length;
  };
  cases.forEach((c) => mountCase(c, onAnswer));
};

const mountTechniques = (root) =>
  mountSearch(root, {
    item: '[data-technique]',
    groups: '[data-group]',
    wordsOf: (card) => card.dataset.technique,
    say: (found) => (found ? `기법 ${found}개` : '맞는 기법이 없습니다. 더 짧은 낱말로 찾아보세요.'),
  });

// 찾는 동안에는 맞는 장이 보이게 권을 펼치고, 검색을 지우면 여기서 펼친 권만 다시 접는다.
const mountShelves = (root) => {
  const books = [...root.querySelectorAll('[data-book]')];
  const symptoms = [...root.querySelectorAll('[data-symptom]')];
  const opened = new Set();

  const openFound = () => books.filter((b) => !b.hidden && !b.open).forEach((b) => { b.open = true; opened.add(b); });
  const closeOpened = () => {
    opened.forEach((b) => { b.open = false; });
    opened.clear();
  };

  mountSearch(root, {
    item: '[data-chapter]',
    groups: '[data-book], [data-shelf]',
    wordsOf: (chapter) => `${chapter.dataset.words} ${chapter.textContent}`,
    say: (found, searching) => {
      if (!searching) return `${books.length}권 ${found}장`;
      return found ? `장 ${found}개` : '맞는 장이 없습니다. 더 짧은 낱말로 찾아보세요.';
    },
    onFilter: (searching) => {
      root.querySelector('[data-start]').hidden = searching;
      root.querySelector('[data-list]').classList.toggle('finding', searching);
      symptoms.forEach((s) => { s.hidden = !searching; });
      if (searching) openFound();
      else closeOpened();
    },
  });
};

document.querySelectorAll('[data-shelves]').forEach(mountShelves);
document.querySelectorAll('[data-techniques]').forEach(mountTechniques);
document.querySelectorAll('[data-practice]').forEach(mountPractice);
document.querySelectorAll('[data-player]').forEach(mountPlayer);
document.querySelectorAll('[data-figure]').forEach(mountFigure);
document.querySelectorAll('[data-predict]').forEach(mountPredict);

// 팝오버가 없는 브라우저와 새 탭 열기는 링크를 그대로 따라가 용어 사전으로 간다.
const openTerm = (event) => {
  const box = document.getElementById(event.currentTarget.dataset.term);
  if (event.metaKey || event.ctrlKey || !box?.showPopover) return;
  event.preventDefault();
  box.showPopover();
};
document.querySelectorAll('a[data-term]').forEach((a) => a.addEventListener('click', openTerm));
