const MODES = [
  { id: 'auto', label: 'Auto' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'person', label: 'Person' },
  { id: 'food', label: 'Food' },
  { id: 'nature', label: 'Nature' },
  { id: 'night', label: 'Night' },
];

const IDS = new Set(MODES.map((mode) => mode.id));

function normalise(mode) {
  const id = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
  return IDS.has(id) ? id : '';
}

const noop = () => {};

export function mountModes(container, { value = 'auto', onChange } = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    return { setScene: noop, setMode: noop, destroy: noop };
  }

  const doc = container.ownerDocument || document;
  const abort = new AbortController();
  const { signal } = abort;
  const chips = new Map();

  const scene = doc.createElement('span');
  scene.className = 'm-scene';
  scene.setAttribute('role', 'status');
  scene.setAttribute('aria-live', 'polite');

  const strip = doc.createElement('div');
  strip.className = 'm-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Camera mode');

  for (const mode of MODES) {
    const chip = doc.createElement('button');
    chip.type = 'button';
    chip.className = 'm-chip';
    chip.dataset.mode = mode.id;
    chip.textContent = mode.label;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => {
      setActive(mode.id);
      try {
        onChange?.(mode.id);
      } catch (err) {
        console.warn('modes onChange failed', err);
      }
    }, { signal });
    chips.set(mode.id, chip);
    strip.appendChild(chip);
  }

  function reveal(chip) {
    const stripBox = strip.getBoundingClientRect();
    if (!stripBox.width || strip.scrollWidth <= strip.clientWidth) return;
    const box = chip.getBoundingClientRect();
    if (box.left < stripBox.left) strip.scrollLeft -= stripBox.left - box.left + 10;
    else if (box.right > stripBox.right) strip.scrollLeft += box.right - stripBox.right + 10;
  }

  function setActive(mode) {
    for (const [id, chip] of chips) {
      chip.setAttribute('aria-pressed', id === mode ? 'true' : 'false');
      if (id === mode) reveal(chip);
    }
  }

  container.appendChild(scene);
  container.appendChild(strip);
  setActive(normalise(value) || 'auto');

  return {
    setScene(text) {
      const raw = typeof text === 'string' ? text.trim() : '';
      scene.textContent = raw ? `looks like: ${raw}` : '';
    },
    setMode(mode) {
      const id = normalise(mode);
      if (id) setActive(id);
    },
    destroy() {
      abort.abort();
      scene.remove();
      strip.remove();
      chips.clear();
    },
  };
}
