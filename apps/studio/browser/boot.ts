/**
 * Runs before the first paint (a classic script in <head>): it applies the
 * saved theme, so a page that follows a chosen theme does not flash Clay first.
 * Nothing else lives here; the app (main.tsx) takes over after it loads.
 */
try {
  const id = localStorage.getItem('omni.theme');
  if (id !== null && /^[a-z0-9-]{1,32}$/.test(id) && id !== 'auto') document.documentElement.dataset.theme = id;
} catch {
  // Storage can be off (private windows); the theme then follows the system.
}
