import { repeated } from './glossary.mjs';
import { text } from './schema.mjs';

export const booksOn = (shelf, books) => books.filter((b) => b.shelf === shelf.id);

// 첫 화면에 보일 증상과 영상은 그 묶음의 것이어야 한다.
const checkPicks = (shelf, books, videos) => {
  const own = booksOn(shelf, books).flatMap((b) => (b.chapters ?? []).map((c) => `${b.slug}/${c.slug}`));
  const video = videos.find((v) => v.id === shelf.video);
  return [
    ...(!shelf.symptom || own.includes(shelf.symptom) ? [] : [`${shelf.id}: 묶음에 없는 장 ${shelf.symptom}`]),
    ...(!shelf.video || own.includes(video?.chapter) ? [] : [`${shelf.id}: 묶음에 없는 영상 ${shelf.video}`]),
  ];
};

const checkShelf = (shelf, books, videos) => [
  ...checkPicks(shelf, books, videos),
  ...text(shelf.title, `${shelf.id}.title`, 14),
  ...text(shelf.about, `${shelf.id}.about`, 50),
  ...(booksOn(shelf, books).length ? [] : [`${shelf.id}: 권이 없음`]),
];

export const checkShelves = (shelves, books, videos = []) => {
  const ids = new Set(shelves.map((s) => s.id));
  return [
    ...shelves.flatMap((s) => checkShelf(s, books, videos)),
    ...repeated(shelves.map((s) => s.id)).map((id) => `두 묶음의 id가 같음: ${id}`),
    ...books.filter((b) => !ids.has(b.shelf)).map((b) => `${b.slug}: 없는 묶음 ${b.shelf}`),
  ];
};
