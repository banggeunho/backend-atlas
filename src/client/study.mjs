import { createProgress } from './progress.mjs';

const SAVE_EVERY = 5;

// 저장소를 막은 브라우저는 localStorage를 읽기만 해도 오류를 낸다.
const openStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
};

const progress = createProgress(openStorage());

const mark = (el, text) => {
  const badge = document.createElement('em');
  badge.className = 'mark';
  badge.textContent = text;
  el.append(badge);
};

const mountBook = (el) => {
  const read = progress.readIn(el.dataset.book);
  if (!read) return;
  const total = Number(el.dataset.total);
  el.style.setProperty('--read', `${Math.min(100, (read / total) * 100)}%`);
  el.classList.add('started');
  el.querySelector('[data-count]').textContent = `${total}장 가운데 ${read}장 읽음`;
};

const mountReadButton = (button) => {
  const { path } = button.closest('[data-path]').dataset;
  const paint = () => {
    const done = progress.isRead(path);
    button.setAttribute('aria-pressed', String(done));
    button.textContent = done ? '읽은 장으로 표시했어요' : '다 읽었어요';
  };
  button.addEventListener('click', () => {
    progress.setRead(path, !progress.isRead(path));
    paint();
  });
  button.hidden = false;
  paint();
};

const mountVideo = (video) => {
  const id = video.dataset.video;
  let saved = 0;
  const save = () => {
    if (!video.duration) return;
    saved = video.currentTime;
    progress.saveTime(id, video.currentTime, video.duration);
  };
  video.addEventListener('loadedmetadata', () => {
    if (!video.currentTime) video.currentTime = progress.resumeAt(id);
  }, { once: true });
  video.addEventListener('timeupdate', () => {
    if (Math.abs(video.currentTime - saved) >= SAVE_EVERY) save();
  });
  video.addEventListener('pause', save);
  video.addEventListener('ended', save);
};

const mountResume = (box) => {
  const last = progress.last();
  if (!last) return;
  const link = document.createElement('a');
  link.href = last.href;
  link.textContent = last.title;
  box.append('이어서 보기: ', link);
  box.hidden = false;
};

// 첫 화면에서 이어 갈 수 있도록 마지막에 연 장이나 영상을 적는다.
const rememberPage = (article) =>
  progress.setLast({ title: article.dataset.page, href: location.pathname.split('/').slice(-2).join('/') });

export const mountStudy = (page) => {
  const all = (selector) => [...page.querySelectorAll(selector)];
  all('[data-book]').forEach(mountBook);
  all('[data-chapter]').filter((el) => progress.isRead(el.dataset.chapter)).forEach((el) => mark(el.querySelector('strong'), '읽음'));
  all('[data-video-card]').filter((el) => progress.isWatched(el.dataset.videoCard)).forEach((el) => mark(el.querySelector('small'), '봤어요'));
  all('[data-read]').forEach(mountReadButton);
  all('[data-video]').forEach(mountVideo);
  all('[data-resume]').forEach(mountResume);
  all('[data-page]').forEach(rememberPage);
};
