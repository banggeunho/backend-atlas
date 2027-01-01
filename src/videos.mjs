import { count, each, text } from './schema.mjs';

const TONES = ['normal', 'ok', 'warn', 'bad', 'plain'];

const checkFigure = (figure, i) => [
  ...text(figure.value, `figures[${i}].value`, 14),
  ...text(figure.label, `figures[${i}].label`, 24),
  ...(TONES.includes(figure.tone) ? [] : [`figures[${i}].tone: 없는 색 ${figure.tone}`]),
];

const checkScenes = (scenes, seconds) => [
  ...count(scenes, 'scenes', 1, 40),
  ...each(scenes, (s, i) => [
    ...count(s.lines, `scenes[${i}].lines`, 1, 20),
    ...(s.at >= (scenes[i - 1]?.at ?? 0) && s.at < seconds ? [] : [`scenes[${i}].at: 시각 ${s.at}이 차례에 맞지 않음`]),
  ]),
];

const checkVideo = (video, chapters) => [
  ...text(video.title, 'title', 50),
  ...(video.seconds > 0 ? [] : ['seconds: 길이가 없음']),
  ...(chapters.has(video.chapter) ? [] : [`chapter: 없는 장 ${video.chapter}`]),
  ...count(video.figures, 'figures', 2, 2),
  ...each(video.figures, checkFigure),
  ...checkScenes(video.scenes, video.seconds),
];

const chapterPaths = (books) => books.flatMap((b) => b.chapters.map((c) => `${b.slug}/${c.slug}`));

export const checkVideos = (videos, books) => {
  const chapters = new Set(chapterPaths(books));
  return videos.flatMap((v) => checkVideo(v, chapters).map((p) => `${v.id} ${p}`));
};

// 같은 장의 영상이 여럿이면 자세한 영상을 먼저 보여 준다.
export const videosOf = (videos, chapter) => videos.filter((v) => v.chapter === chapter).sort((a, b) => b.seconds - a.seconds);

export const inBookOrder = (videos, books) => chapterPaths(books).flatMap((path) => videosOf(videos, path));

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
