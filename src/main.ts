import './style.css';
import { codeFromHash } from './net';
import { App } from './ui/app';

const root = document.getElementById('ui')!;
const app = new App(root);
app.home();

/** Invite links look like .../#join=ABC123: open the join flow straight away. */
function handleHash(): void {
  const code = codeFromHash(location.hash);
  if (!code) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (app.prefs.name.trim()) void app.joinOnline(code);
  else app.joinDialog(code);
}
handleHash();
window.addEventListener('hashchange', handleHash);

// Fade out the boot splash once the first screen is in place.
requestAnimationFrame(() => {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 400);
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    /* offline support is optional */
  });
}
