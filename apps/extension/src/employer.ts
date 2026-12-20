import { fillForm } from "./form.js";

// Re-filling a wizard step replaces the previous listeners, not the user's values.
const state = globalThis as typeof globalThis & { nori?: AbortController };
state.nori?.abort();
const controller = state.nori = new AbortController();
chrome.runtime.onMessage.addListener(function receive(msg, sender, reply) {
  if (sender.url !== chrome.runtime.getURL("popup.html") || new URL(msg.bundle.applyUrl).origin !== location.origin) return;
  chrome.runtime.onMessage.removeListener(receive);
  reply(fillForm(msg.bundle, change => void chrome.runtime.sendMessage({ change }), controller.signal));
});
