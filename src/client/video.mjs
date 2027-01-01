export const mountPlayButton = (button) => {
  const video = button.parentElement.querySelector('video');
  video.controls = false;
  button.hidden = false;
  button.addEventListener('click', () => video.play());
  video.addEventListener('play', () => {
    video.controls = true;
    button.hidden = true;
  }, { once: true });
};

// 대본의 시각을 누르면 그 장면부터 재생하고, 재생 중인 장면을 대본에 표시한다.
export const mountScript = (root) => {
  const video = root.querySelector('video');
  const scenes = [...root.querySelectorAll('[data-seek]')];
  const seek = (at) => {
    const go = () => { video.currentTime = at; video.play(); };
    if (video.readyState) go();
    else {
      video.addEventListener('loadedmetadata', go, { once: true });
      video.load();
    }
    video.scrollIntoView({ block: 'nearest' });
  };
  scenes.forEach((b) => b.addEventListener('click', () => seek(Number(b.dataset.seek))));
  video.addEventListener('timeupdate', () => {
    const now = scenes.findLast((b) => Number(b.dataset.seek) <= video.currentTime + 0.1);
    scenes.forEach((b) => b.closest('li').classList.toggle('now', b === now));
  });
};
