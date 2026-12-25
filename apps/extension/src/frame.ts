/**
 * Runs only in Greenhouse's own form frames on companies' career sites (manifest.json). It reads nothing: it tells the
 * extension the form is there, which fills it only in a tab Nori opened for that very job.
 */
if (window !== window.top) void chrome.runtime.sendMessage({ frame: true }).catch(() => {});
