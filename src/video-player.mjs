import { escapeHtml } from './text.mjs';
import { clock } from './videos.mjs';

export const thumb = (video, root) => `${root}videos/thumbs/${video.id}.webp`;

const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4l13 8-13 8z"/></svg>';

// 스크립트가 있으면 처음에는 썸네일이 가려지지 않도록 조작 줄 대신 큰 재생 단추를 보인다.
export const videoPlayer = (video, root) =>
  `<div class="screen"><video controls playsinline preload="none" width="1600" height="900" poster="${thumb(video, root)}" src="${root}videos/${video.id}.mp4" data-video="${video.id}" aria-label="${escapeHtml(video.title)}"></video><button type="button" data-play hidden>${PLAY}<span>재생 ${clock(video.seconds)}</span></button></div>`;
