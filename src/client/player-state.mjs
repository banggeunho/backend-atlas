export const start = (lengths, scenario = Object.keys(lengths)[0]) => ({ lengths, scenario, step: 1, playing: false });

const lastStep = (s) => s.lengths[s.scenario];

const clamp = (s, step) => Math.min(Math.max(step, 1), lastStep(s));

const ACTIONS = {
  next: (s) => ({ ...s, step: clamp(s, s.step + 1), playing: false }),
  prev: (s) => ({ ...s, step: clamp(s, s.step - 1), playing: false }),
  pause: (s) => ({ ...s, playing: false }),
  play: (s) => ({ ...s, step: s.step === lastStep(s) ? 1 : s.step, playing: true }),
  select: (s, scenario) => ({ ...s, scenario, step: 1, playing: true }),
  tick: (s) => {
    if (!s.playing) return s;
    const step = clamp(s, s.step + 1);
    return { ...s, step, playing: step < lastStep(s) };
  },
};

export const reduce = (state, action, value) => ACTIONS[action](state, value);
