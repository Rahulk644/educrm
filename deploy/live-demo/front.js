// The video opens over the page. Its address is /#video, so it can be shared, and Back closes it.
// Without this script the button is a plain link to the video file.
const player = document.getElementById('player');
const video = player.querySelector('video');
const wantsVideo = () => location.hash === '#video';

document.getElementById('watch').addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  history.pushState({ opened: true }, '', '#video');
  player.showModal();
  video.play().catch(() => {}); // If the browser says no, the play button is still there.
});

document.getElementById('close').addEventListener('click', () => player.close());
player.addEventListener('click', (event) => event.target === player && player.close());
player.addEventListener('close', () => {
  video.pause();
  if (!wantsVideo()) return;
  if (history.state?.opened) history.back();
  else history.replaceState(null, '', location.pathname);
});

const follow = () => {
  if (wantsVideo() && !player.open) player.showModal();
  if (!wantsVideo() && player.open) player.close();
};
addEventListener('popstate', follow);
follow();
