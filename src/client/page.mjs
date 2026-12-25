import { reduce, start } from './player-state.mjs';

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
    el.classList.toggle('later', step > state.step);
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
  const conclusion = document.querySelector('[data-conclusion]');
  const options = [...root.querySelectorAll('[data-option]')];
  const choose = (picked) => {
    options.forEach((o) => {
      o.classList.toggle('picked', o === picked);
      o.classList.toggle('answer', 'correct' in o.dataset);
      o.querySelector('.why').hidden = o !== picked && !('correct' in o.dataset);
    });
    conclusion.hidden = false;
  };
  options.forEach((o) => o.querySelector('button').addEventListener('click', () => choose(o)));
  document.querySelector('[data-skip]').addEventListener('click', () => {
    choose(null);
    conclusion.scrollIntoView({ block: 'center' });
  });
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

document.querySelectorAll('[data-practice]').forEach(mountPractice);
document.querySelectorAll('[data-player]').forEach(mountPlayer);
document.querySelectorAll('[data-figure]').forEach(mountFigure);
document.querySelectorAll('[data-predict]').forEach(mountPredict);
