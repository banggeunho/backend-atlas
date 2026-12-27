import { repeated } from './glossary.mjs';
import { count, each, text } from './schema.mjs';

const LIMITS = { name: 24, original: 50, when: 70, how: 90, caution: 120 };

const checkPlace = (place, path, chapters) => {
  if (Object.keys(place).length !== 1) return [`${path}: chapter와 upcoming 가운데 하나만 적어야 함`];
  if (!('chapter' in place)) return text(place.upcoming, `${path}.upcoming`, 30);
  return chapters.has(place.chapter) ? [] : [`${path}: 없는 장 ${place.chapter}`];
};

const checkRelated = (id, technique, ids) => {
  if (id === technique.id) return [`${technique.name}: 자기 자신을 함께 쓰는 기법으로 가리킴`];
  return ids.has(id) ? [] : [`${technique.name}: 없는 기법 ${id}`];
};

const checkTechnique = (technique, { chapters, groups, ids }) => {
  const label = technique.name || technique.id;
  return [
    ...(/^[a-z0-9-]+$/.test(technique.id ?? '') ? [] : [`${label}.id: 영어 소문자, 숫자, 하이픈으로 적어야 함`]),
    ...Object.entries(LIMITS).flatMap(([key, max]) => text(technique[key], `${label}.${key}`, max)),
    ...count(technique.keywords, `${label}.keywords`, 1, 10),
    ...each(technique.keywords, (k, i) => text(k, `${label}.keywords[${i}]`, 20)),
    ...(groups.has(technique.group) ? [] : [`${label}: 없는 묶음 ${technique.group}`]),
    ...count(technique.chapters, `${label}.chapters`, 1, 5),
    ...each(technique.chapters, (c, i) => checkPlace(c, `${label}.chapters[${i}]`, chapters)),
    ...count(technique.related, `${label}.related`, 1, 3),
    ...each(technique.related, (id) => checkRelated(id, technique, ids)),
  ];
};

const checkGroup = (group, techniques) => [
  ...text(group.title, `묶음 ${group.id}.title`, 14),
  ...text(group.when, `묶음 ${group.id}.when`, 50),
  ...(techniques.some((t) => t.group === group.id) ? [] : [`묶음 ${group.id}: 기법이 없음`]),
];

const sameName = (values) => repeated(values.filter(Boolean).map((v) => v.toLowerCase()));

export const checkTechniques = ({ groups, techniques }, books) => {
  const known = {
    chapters: new Set(books.flatMap((b) => b.chapters.map((c) => `${b.slug}/${c.slug}`))),
    groups: new Set(groups.map((g) => g.id)),
    ids: new Set(techniques.map((t) => t.id)),
  };
  return [
    ...groups.flatMap((g) => checkGroup(g, techniques)),
    ...techniques.flatMap((t) => checkTechnique(t, known)),
    ...repeated([...groups, ...techniques].map((x) => x.id)).map((id) => `두 항목의 id가 같음: ${id}`),
    ...sameName(techniques.flatMap((t) => [t.name, t.original])).map((name) => `두 항목의 이름이 같음: ${name}`),
  ];
};
