const captions = ['하나', '둘', '셋'];
const state = (id) => ({ id, label: id, captions, nodes: { a: { step: 1 }, b: { step: 2 } }, edges: { e: { step: 3 } } });
const diagram = { type: 'flow', label: '두 상자', nodes: [{ id: 'a', label: '가', col: 0, row: 0 }, { id: 'b', label: '나', col: 0, row: 1 }], edges: [{ id: 'e', from: 'a', to: 'b' }] };
const figure = (answers) => ({ figure: { kind: '구성도', answers, note: '설명', diagram } });
const quiz = { question: '무엇일까요?', options: [{ text: '맞음', correct: true, why: '까닭' }, { text: '틀림', why: '까닭' }] };
const source = { title: '문서', url: 'https://example.com', version: '1' };

const long = { text: '가'.repeat(250) };
const card = { card: { term: '곁가지', summary: '더 깊은 이야기', body: ['그림 없이 글만 있어도 됩니다.'] } };

export const outline = [
  { slug: '01-sample', topic: '첫 주제', title: '견본' },
  { slug: '02-later', topic: '다음 주제', title: '다음 견본' },
];

export const theory = () => structuredClone({
  number: 1,
  slug: '01-sample',
  title: '견본',
  opening: ['아는 장면입니다.', '왜 그럴까요?'],
  sections: [
    { title: '하나', blocks: [long, long, long, long, figure('첫 질문?')] },
    { title: '둘', blocks: [long, long, long, long, figure('둘째 질문?'), { animation: { ...diagram, states: [state('one')] } }] },
    { title: '셋', blocks: [long, long, long, long, { myth: { wrong: '오해', right: '사실' } }] },
    { title: '넷', blocks: [long, long, long, long, card] },
  ],
  summary: ['처음 질문의 답입니다.'],
  terms: ['가', '나', '다'].map((term) => ({ term, is: '뜻' })),
  quiz: [quiz, quiz],
  interview: [{ question: '설명해 보세요.', answer: ['모범 답입니다.'] }],
  next: '남은 질문은 무엇일까요?',
  related: [{ chapter: 'linux/01-process-thread', why: '여기서 만납니다.' }],
  readings: ['가', '나'].map((title) => ({ title, url: 'https://example.com/read', why: '그림이 좋습니다.' })),
  sources: [source, source, source],
});
