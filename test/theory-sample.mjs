const captions = ['하나', '둘', '셋'];
const state = (id) => ({ id, label: id, captions, nodes: { a: { step: 1 }, b: { step: 2 } }, edges: { e: { step: 3 } } });
const diagram = { type: 'flow', label: '두 상자', nodes: [{ id: 'a', label: '가', col: 0, row: 0 }, { id: 'b', label: '나', col: 0, row: 1 }], edges: [{ id: 'e', from: 'a', to: 'b' }] };
const figure = (answers) => ({ figure: { kind: '구성도', answers, note: '설명', diagram } });
const quiz = { question: '무엇일까요?', options: [{ text: '맞음', correct: true, why: '까닭' }, { text: '틀림', why: '까닭' }] };
const source = { title: '문서', url: 'https://example.com', version: '1' };

export const theory = () => structuredClone({
  number: 1,
  title: '견본',
  definition: '한 줄 정의입니다.',
  why: ['첫 까닭입니다.', '둘째 까닭입니다.'],
  animation: { ...diagram, states: [state('one'), state('two')] },
  sections: [
    { title: '하나', blocks: [{ text: '글' }, figure('첫 질문?')] },
    { title: '둘', blocks: [{ text: '글' }, figure('둘째 질문?')] },
    { title: '셋', blocks: [{ text: '글' }, { myth: { wrong: '오해', right: '사실' } }] },
  ],
  quiz: [quiz, quiz],
  related: [{ chapter: 'linux/01-process-thread', why: '여기서 만납니다.' }],
  sources: [source, source, source],
});
