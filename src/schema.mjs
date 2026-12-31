import { DIAGRAM_TYPES, statesOf } from './diagrams/index.mjs';

export const FIGURE_KINDS = [
  '구성도', '트래픽 흐름도', '순서도', '내부 구조도', '상태도', '장애 전파도', '비교', '타임라인', '진단 흐름도',
];

const LIMITS = { symptom: 90, conclusion: 90, note: 170, misconception: 160, text: 260 };

export const FITS = ['best', 'ok', 'poor'];

export const text = (value, path, max = Infinity) => {
  if (typeof value !== 'string' || !value.trim()) return [`${path}: 비어 있음`];
  return value.length > max ? [`${path}: ${value.length}자, 상한 ${max}자`] : [];
};

export const count = (list, path, min, max) => {
  const size = Array.isArray(list) ? list.length : 0;
  return size < min || size > max ? [`${path}: ${size}개, ${min}~${max}개여야 함`] : [];
};

export const each = (list, check) => (Array.isArray(list) ? list.flatMap(check) : []);

const flowRefs = (diagram, path) => {
  const ids = new Set(diagram.nodes?.map((n) => n.id));
  const edgeIds = new Set(diagram.edges?.map((e) => e.id));
  return [
    ...each(diagram.edges, (e) => [e.from, e.to].filter((n) => !ids.has(n)).map((n) => `${path}: 없는 노드 ${n}`)),
    ...each(diagram.groups, (g) => g.nodes.filter((n) => !ids.has(n)).map((n) => `${path}: 없는 노드 ${n}`)),
    ...statesOf(diagram).flatMap((s) => [
      ...Object.keys(s.nodes ?? {}).filter((n) => !ids.has(n)).map((n) => `${path}: 상태 ${s.id}의 없는 노드 ${n}`),
      ...Object.keys(s.edges ?? {}).filter((e) => !edgeIds.has(e)).map((e) => `${path}: 상태 ${s.id}의 없는 선 ${e}`),
    ]),
  ];
};

const sequenceRefs = (diagram, path) => {
  const ids = new Set(diagram.actors?.map((a) => a.id));
  const events = [...(diagram.events ?? []), ...statesOf(diagram).flatMap((s) => s.events ?? [])];
  return events
    .flatMap((e) => (e.type === 'message' ? [e.from, e.to] : [e.actor]))
    .filter((a) => !ids.has(a))
    .map((a) => `${path}: 없는 참여자 ${a}`);
};

const tableRefs = (diagram, path) =>
  statesOf(diagram)
    .flatMap((s) => s.rows ?? diagram.rows ?? [])
    .filter((r) => r.cells.length !== diagram.columns.length)
    .map((r) => `${path}: ${r.label} 줄의 칸 수가 열 수와 다름`);

const flatBoxes = (boxes) => each(boxes, (b) => [b, ...flatBoxes(b.children)]);

const layerRefs = (diagram, path) => {
  const ids = flatBoxes(diagram.boxes).map((b) => b.id);
  const changed = statesOf(diagram).flatMap((s) => [s, ...(s.steps ?? [])].flatMap((c) => Object.keys(c.nodes ?? {})));
  return [
    ...ids.filter((id, i) => !id || ids.indexOf(id) !== i).map((id) => `${path}: 상자 id가 없거나 겹침 "${id ?? ''}"`),
    ...changed.filter((id) => !ids.includes(id)).map((id) => `${path}: 없는 상자 ${id}`),
    ...statesOf(diagram)
      .filter((s) => s.steps && s.steps.length !== s.captions?.length)
      .map((s) => `${path}: ${s.id}의 단계 수와 설명 수가 다름`),
  ];
};

const pictureRefs = ({ height, art }, path) => [
  ...(height > 0 ? [] : [`${path}: 그림의 높이가 없음`]),
  ...text(art, `${path}.art`),
  ...(/#[0-9a-f]{3,8}\b|<script|<image|rgb\(/i.test(art ?? '') ? [`${path}: 색은 클래스로만 정하고 외부 그림은 쓰지 않음`] : []),
];

const REFS = { flow: flowRefs, sequence: sequenceRefs, bars: () => [], table: tableRefs, layers: layerRefs, picture: pictureRefs };

// 상태 id는 화살표 marker의 url(#id)에 들어가므로 공백이 있으면 화살표 머리가 사라진다.
const checkStateId = (state, path) =>
  /^\S+$/.test(state.id ?? '') ? [] : [`${path}: 상태 id가 비었거나 공백이 있음 "${state.id ?? ''}"`];

const checkDiagram = (diagram, path) => {
  if (!DIAGRAM_TYPES.includes(diagram?.type)) return [`${path}: 알 수 없는 도식 형식 ${diagram?.type}`];
  return [
    ...text(diagram.label, `${path}.label`),
    ...statesOf(diagram).flatMap((s) => checkStateId(s, path)),
    ...REFS[diagram.type](diagram, path),
  ];
};

const checkAnimation = (animation, path = 'animation', minStates = 2) => [
  ...checkDiagram(animation, path),
  ...count(animation?.states, `${path}.states`, minStates, 4),
  ...each(animation?.states, (s) => [
    ...count(s.captions, `${path}.${s.id}.captions`, 3, 8),
    ...each(s.captions, (c, i) => text(c, `${path}.${s.id}.captions[${i}]`, 90)),
  ]),
];

const checkFigure = (figure, path) => {
  return [
    ...(FIGURE_KINDS.includes(figure.kind) ? [] : [`${path}: 알 수 없는 종류 ${figure.kind}`]),
    ...text(figure.answers, `${path}.answers`, 60),
    ...text(figure.note, `${path}.note`, LIMITS.note),
    ...each(figure.diagram?.states, (s) => (s.note === undefined ? [] : text(s.note, `${path}.${s.id}.note`, 90))),
    ...checkDiagram(figure.diagram, `${path}.diagram`),
  ];
};

const checkPredict = (predict, path = 'predict') => [
  ...text(predict?.question, `${path}.question`, 120),
  ...count(predict?.options, `${path}.options`, 2, 4),
  ...(predict?.options?.filter((o) => o.correct).length === 1 ? [] : [`${path}: 정답은 하나여야 함`]),
  ...each(predict?.options, (o, i) => text(o.why, `${path}.options[${i}].why`, 140)),
];

const checkExperiment = (e, path) => [
  ...text(e.setup, `${path}.setup`, 260),
  ...text(e.output, `${path}.output`),
  ...text(e.reading, `${path}.reading`, 260),
];

const checkSteps = (steps, path) => [
  ...count(steps, path, 2, 6),
  ...each(steps, (d, i) => ['symptom', 'look', 'judge'].flatMap((k) => text(d[k], `${path}[${i}].${k}`, 200))),
];

const checkMyth = (m, path) => [...text(m.wrong, `${path}.wrong`, 80), ...text(m.right, `${path}.right`, LIMITS.misconception)];

const checkCard = (card, path) => [
  ...text(card.term, `${path}.term`, 40),
  ...text(card.summary, `${path}.summary`, 80),
  ...count(card.body, `${path}.body`, 1, 4),
  ...each(card.body, (p, i) => text(p, `${path}.body[${i}]`, LIMITS.text)),
  ...(card.figure ? checkFigure(card.figure, `${path}.figure`) : []),
  ...(card.animation ? checkAnimation(card.animation, `${path}.animation`, 1) : []),
];

const checkCode = (code, path) => [
  ...text(code.title, `${path}.title`, 50),
  ...text(code.source, `${path}.source`, 900),
  ...(code.source ?? '').split('\n').filter((l) => l.length > 42).map((l) => `${path}: 휴대폰에서 잘리는 줄(42자 초과): ${l}`),
];

const checkPoints = (list, path) => [
  ...count(list, path, 2, 7),
  ...each(list, (p, i) => [...text(p.term, `${path}[${i}].term`, 30), ...text(p.is, `${path}[${i}].is`, 90)]),
];

const checkExample = (e, path) => [
  ...text(e.title, `${path}.title`, 40),
  ...count(e.body, `${path}.body`, 1, 3),
  ...each(e.body, (p, i) => text(p, `${path}.body[${i}]`, 160)),
];

const checkScene = (s, path) => [
  ...text(s.title, `${path}.title`, 40),
  ...(/^[a-z0-9-]+\.webp$/.test(s.image ?? '') ? [] : [`${path}.image: webp 파일 이름이 아님`]),
  ...text(s.alt, `${path}.alt`, 120),
  ...count(s.pairs, `${path}.pairs`, 2, 4),
  ...each(s.pairs, (p, i) => [...text(p.seen, `${path}.pairs[${i}].seen`, 24), ...text(p.means, `${path}.pairs[${i}].means`, 30)]),
  ...text(s.note, `${path}.note`, 90),
];

const BLOCKS = {
  heading: (value, path) => text(value, path, 40),
  points: checkPoints,
  example: checkExample,
  scene: checkScene,
  text: (value, path) => text(value, path, LIMITS.text),
  figure: checkFigure,
  experiment: checkExperiment,
  steps: checkSteps,
  myth: checkMyth,
  card: checkCard,
  code: checkCode,
  animation: (value, path) => checkAnimation(value, path, 1),
};

const checkBlock = (block, path) => {
  const [type, ...rest] = Object.keys(block);
  if (rest.length || !BLOCKS[type]) return [`${path}: 알 수 없는 조각 ${Object.keys(block).join(',')}`];
  return BLOCKS[type](block[type], `${path}.${type}`);
};

const checkSections = (sections, min = 4, max = 8, blocks = 14) => [
  ...count(sections, 'sections', min, max),
  ...each(sections, (s, i) => [
    ...text(s.title, `sections[${i}].title`, 30),
    ...count(s.blocks, `sections[${i}].blocks`, 2, blocks),
    ...each(s.blocks, (b, j) => checkBlock(b, `sections[${i}].blocks[${j}]`)),
  ]),
];

export const blocksOf = (chapter, type) =>
  each(chapter.sections, (s) => each(s.blocks, (b) => (b[type] ? [b[type]] : [])));

const checkCardPictures = (chapter) =>
  blocksOf(chapter, 'card')
    .filter((c) => !c.figure && !c.animation)
    .map((c) => `카드 ${c.term}: 그림이나 애니메이션이 있어야 함`);

const checkAmounts = (chapter) => [
  ...checkCardPictures(chapter),
  ...count(blocksOf(chapter, 'figure'), '그림', 4, 12),
  ...count(blocksOf(chapter, 'experiment'), '실험', 1, 2),
  ...count(blocksOf(chapter, 'steps'), '진단 순서', 1, 1),
  ...count(blocksOf(chapter, 'myth'), '오해', 1, 3),
  ...count(blocksOf(chapter, 'card'), '개념 카드', 2, 8),
  ...count(blocksOf(chapter, 'animation'), '본문의 애니메이션', 0, 4),
  ...count(blocksOf(chapter, 'scene'), '장면 삽화', 0, 0),
];

const checkCase = (item, path, ids) => {
  const judged = Object.entries(item.judge ?? {});
  const missing = ids.filter((id) => !item.judge?.[id]).map((id) => `${path}: ${id}의 판정이 없음`);
  const unknown = judged.filter(([id]) => !ids.includes(id)).map(([id]) => `${path}: 없는 선택지 ${id}`);
  return [
    ...text(item.label, `${path}.label`, 16),
    ...count(item.conditions, `${path}.conditions`, 2, 4),
    ...each(item.conditions, (c, i) => text(c, `${path}.conditions[${i}]`, 60)),
    ...missing,
    ...unknown,
    ...judged.flatMap(([id, j]) => [
      ...(FITS.includes(j.fit) ? [] : [`${path}.${id}: 알 수 없는 판정 ${j.fit}`]),
      ...text(j.why, `${path}.${id}.why`, 120),
    ]),
    ...(judged.filter(([, j]) => j.fit === 'best').length === 1 ? [] : [`${path}: 가장 알맞은 선택은 하나여야 함`]),
  ];
};

const checkPractice = (practice) => {
  const ids = each(practice?.options, (o) => [o.id]);
  return [
    ...text(practice?.question, 'practice.question', 120),
    ...count(practice?.options, 'practice.options', 3, 4),
    ...each(practice?.options, (o, i) => text(o.label, `practice.options[${i}].label`, 30)),
    ...count(practice?.cases, 'practice.cases', 3, 4),
    ...each(practice?.cases, (c, i) => checkCase(c, `practice.cases[${i}]`, ids)),
    ...text(practice?.rule, 'practice.rule', 160),
  ];
};

const checkSituation = (situation) => [
  ...count(situation?.story, 'situation.story', 2, 4),
  ...each(situation?.story, (p, i) => text(p, `situation.story[${i}]`, 180)),
  ...count(situation?.facts, 'situation.facts', 2, 4),
  ...each(situation?.facts, (f, i) => [
    ...text(f.label, `situation.facts[${i}].label`, 14),
    ...text(f.value, `situation.facts[${i}].value`, 24),
  ]),
];

const checkConcepts = (concepts) => [
  ...count(concepts, 'concepts', 2, 6),
  ...each(concepts, (c, i) => [
    ...text(c.term, `concepts[${i}].term`, 24),
    ...text(c.is, `concepts[${i}].is`, 130),
    ...text(c.here, `concepts[${i}].here`, 100),
  ]),
];

const checkPlace = (place, path) => [
  ...count(place, 'place', 1, path.length),
  ...each(place, (p) => (path.includes(p) ? [] : [`place: 책의 경로에 없는 위치 ${p}`])),
];

const checkSource = (source, i) => [
  ...text(source.title, `sources[${i}].title`),
  ...(/^https:\/\//.test(source.url ?? '') ? [] : [`sources[${i}].url: https 주소가 아님`]),
  ...text(source.version, `sources[${i}].version`),
];

export const checkChapter = (chapter, book = {}) => {
  return [
    ...text(chapter.title, 'title', 40),
    ...text(chapter.symptom, 'symptom', LIMITS.symptom),
    ...(book.path ? checkPlace(chapter.place, book.path) : []),
    ...checkSituation(chapter.situation),
    ...checkConcepts(chapter.concepts),
    ...checkPredict(chapter.predict),
    ...checkAnimation(chapter.animation),
    ...text(chapter.conclusion, 'conclusion', LIMITS.conclusion),
    ...checkSections(chapter.sections, 4, 8, 24),
    ...each(chapter.sections, checkFrame),
    ...checkAmounts(chapter),
    ...checkQuestions(chapter),
    ...checkPractice(chapter.practice),
    ...text(chapter.explain?.prompt, 'explain.prompt', 120),
    ...text(chapter.explain?.answer, 'explain.answer', 320),
    ...count(chapter.sources, 'sources', 3, 24),
    ...each(chapter.sources, checkSource),
  ];
};

const checkQuestions = (page) => {
  const questions = blocksOf(page, 'figure').map((f) => f.answers);
  return new Set(questions).size === questions.length ? [] : ['figures: 같은 질문에 답하는 그림이 있음'];
};

const THEORY_BLOCKS = ['heading', 'points', 'example', 'scene', 'text', 'figure', 'code', 'myth', 'animation', 'card'];

const checkTheoryBlocks = (page) =>
  Object.keys(BLOCKS)
    .filter((type) => !THEORY_BLOCKS.includes(type) && blocksOf(page, type).length)
    .map((type) => `개념 정리에 쓰지 않는 조각 ${type}`);

const checkImages = (page, images = []) =>
  blocksOf(page, 'scene')
    .filter((s) => !images.includes(s.image))
    .map((s) => `삽화 파일이 없음: images/${s.image}`);

const checkParagraphs = (list, path, min, max) => [
  ...count(list, path, min, max),
  ...each(list, (p, i) => text(p, `${path}[${i}]`, LIMITS.text)),
];

const checkOpening = (opening) => [
  ...checkParagraphs(opening, 'opening', 2, 5),
  ...(each(opening, (p) => [p]).some((p) => p.includes('?')) ? [] : ['opening: 글 전체가 답할 질문이 없음']),
];

const cardPictures = (page, type) => blocksOf(page, 'card').flatMap((c) => (c[type] ? [c[type]] : []));

export const picturesOf = (page, type) => [...blocksOf(page, type), ...cardPictures(page, type)];

const readingOf = (page) => [
  page.recap ?? '',
  ...each(page.opening, (p) => [p]),
  ...blocksOf(page, 'text'),
  ...each(page.sections, (s) => [s.key ?? '', ...(s.wrap ?? [])]),
  ...blocksOf(page, 'points').flat().flatMap((p) => [p.term, p.is]),
  ...blocksOf(page, 'example').flatMap((e) => [e.title, ...e.body]),
  ...blocksOf(page, 'scene').flatMap((s) => [s.title, s.note, ...s.pairs.flatMap((p) => [p.seen, p.means])]),
  ...blocksOf(page, 'myth').flatMap((m) => [m.wrong, m.right]),
  ...blocksOf(page, 'card').flatMap((c) => [c.term, c.summary, ...c.body]),
  ...picturesOf(page, 'figure').flatMap((f) => [f.answers, f.note]),
  ...picturesOf(page, 'animation').flatMap((a) => a.states.flatMap((s) => s.captions ?? [])),
  ...each(page.summary, (p) => [p]),
];

export const readingLength = (page) => readingOf(page).join('').length;

const checkLength = (page) => {
  const size = readingLength(page);
  return size < 2500 || size > 15000 ? [`분량: ${size}자, 2500~15000자여야 함`] : [];
};

const checkInterview = (list) => [
  ...count(list, 'interview', 1, 5),
  ...each(list, (item, i) => [
    ...text(item.question, `interview[${i}].question`, 90),
    ...checkParagraphs(item.answer, `interview[${i}].answer`, 1, 3),
  ]),
];

const checkReading = (item, i) => [
  ...text(item.title, `readings[${i}].title`, 60),
  ...text(item.why, `readings[${i}].why`, 100),
  ...(/^https:\/\//.test(item.url ?? '') ? [] : [`readings[${i}].url: https 주소가 아님`]),
];

const checkTerms = (list) => [
  ...count(list, 'terms', 3, 30),
  ...each(list, (t, i) => [...text(t.term, `terms[${i}].term`, 40), ...text(t.is, `terms[${i}].is`, 80)]),
];

const checkOrder = (page, { outline }) => {
  const at = each(outline, (o) => [o.slug]).indexOf(page.slug);
  return [
    ...(at < 0 ? ['책의 장 순서(outline)에 없는 장'] : []),
    ...(at >= 0 && outline[at].title !== page.title ? ['title: 장 순서(outline)에 적은 제목과 다름'] : []),
    ...(at > 0 ? text(page.recap, 'recap', LIMITS.text) : []),
    ...(at >= 0 && at < outline.length - 1 ? text(page.next, 'next', LIMITS.text) : []),
  ];
};

const checkFrame = (section, i) => [
  ...(section.key === undefined ? [] : text(section.key, `sections[${i}].key`, 90)),
  ...(section.wrap === undefined ? [] : [...count(section.wrap, `sections[${i}].wrap`, 1, 3), ...each(section.wrap, (w) => text(w, `sections[${i}].wrap`, 70))]),
];

// 개념 정리는 장애 상황 없이 이론만 다루므로 상황, 실험, 진단 순서가 없다.
export const checkTheory = (page, book) => [
  ...text(page.title, 'title', 30),
  ...checkOrder(page, book),
  ...checkOpening(page.opening),
  ...checkImages(page, book.images),
  ...checkSections(page.sections, 4, 12),
  ...each(page.sections, checkFrame),
  ...checkParagraphs(page.summary, 'summary', 1, 3),
  ...checkTerms(page.terms),
  ...checkTheoryBlocks(page),
  ...checkLength(page),
  ...count([...picturesOf(page, 'figure'), ...picturesOf(page, 'animation')], '그림', 3, 20),
  ...count(picturesOf(page, 'animation'), '애니메이션', 1, 6),
  ...count(blocksOf(page, 'card'), '개념 카드', 0, 5),
  ...count(blocksOf(page, 'myth'), '오해', 0, 4),
  ...checkQuestions(page),
  ...count(page.quiz, 'quiz', 2, 8),
  ...each(page.quiz, (q, i) => checkPredict(q, `quiz[${i}]`)),
  ...checkInterview(page.interview),
  ...count(page.related, 'related', 1, 4),
  ...each(page.related, (r, i) => text(r.why, `related[${i}].why`, 60)),
  ...count(page.readings, 'readings', 2, 5),
  ...each(page.readings, checkReading),
  ...count(page.sources, 'sources', 3, 30),
  ...each(page.sources, checkSource),
];

export const isTheory = (book) => book.kind === 'theory';

export const checkPage = (page, book) => (isTheory(book) ? checkTheory(page, book) : checkChapter(page, book));

export const checkRelated = (books) => {
  const chapters = new Set(books.filter((b) => !isTheory(b)).flatMap((b) => b.chapters.map((c) => `${b.slug}/${c.slug}`)));
  return books.filter(isTheory).flatMap((b) =>
    b.chapters.flatMap((c) =>
      each(c.related, (r) => (chapters.has(r.chapter) ? [] : [`${b.slug}/${c.slug} related: 없는 장 ${r.chapter}`])),
    ),
  );
};

export const findPrivateWords = (raw, words) =>
  words.filter((w) => raw.toLowerCase().includes(w.toLowerCase())).map((w) => `공개하면 안 되는 낱말: ${w}`);
