import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const readImages = (dir) => (existsSync(join(dir, 'images')) ? readdirSync(join(dir, 'images')).filter((f) => f.endsWith('.webp')).sort() : []);

export const readBooks = (root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const dir = join(root, d.name);
      const chapters = readdirSync(dir)
        .filter((f) => /^\d+-.+\.json$/.test(f))
        .sort()
        .map((f) => ({ slug: f.replace('.json', ''), raw: readFileSync(join(dir, f), 'utf8') }))
        .map(({ slug, raw }) => ({ ...JSON.parse(raw), slug, raw }));
      return { ...readJson(join(dir, 'book.json')), slug: d.name, chapters, images: readImages(dir) };
    })
    .sort((a, b) => a.order - b.order);

export const readGlossary = (root) => {
  const path = join(root, 'glossary.json');
  return existsSync(path) ? readJson(path) : [];
};

export const readShelves = (root) => readJson(join(root, 'shelves.json'));

export const readTechniques = (root) => readJson(join(root, 'techniques.json'));

export const readVideos = (root) =>
  readdirSync(root)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ ...readJson(join(root, f)), id: f.replace('.json', '') }));

export const readPrivateWords = (path) =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
