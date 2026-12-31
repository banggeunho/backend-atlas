import { repeated } from './glossary.mjs';
import { text } from './schema.mjs';

export const booksOn = (shelf, books) => books.filter((b) => b.shelf === shelf.id);

const checkShelf = (shelf, books) => [
  ...text(shelf.title, `${shelf.id}.title`, 14),
  ...text(shelf.about, `${shelf.id}.about`, 50),
  ...(booksOn(shelf, books).length ? [] : [`${shelf.id}: 권이 없음`]),
];

export const checkShelves = (shelves, books) => {
  const ids = new Set(shelves.map((s) => s.id));
  return [
    ...shelves.flatMap((s) => checkShelf(s, books)),
    ...repeated(shelves.map((s) => s.id)).map((id) => `두 묶음의 id가 같음: ${id}`),
    ...books.filter((b) => !ids.has(b.shelf)).map((b) => `${b.slug}: 없는 묶음 ${b.shelf}`),
  ];
};
