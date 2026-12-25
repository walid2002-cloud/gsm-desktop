// Effet 3D léger : la carte suit le pointeur (souris uniquement, désactivé si « réduire les animations »).
const SELECTOR = '.tilt-3d, .stat-v2, .hub-card, .class-hero, .prof-card';
let installed = false;

export function installTilt3d() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const fine = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (!fine?.matches || reduce?.matches) return;

  let current = null;
  let frame = 0;
  let last = null;

  const reset = (el) => {
    if (!el) return;
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.classList.remove('is-tilting');
  };

  document.addEventListener(
    'pointermove',
    (e) => {
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const target = last.target instanceof Element ? last.target.closest(SELECTOR) : null;
        if (target !== current) {
          reset(current);
          current = target;
        }
        if (!current || current.closest('.modal-panel')) return;
        const r = current.getBoundingClientRect();
        const x = (last.clientX - r.left) / r.width - 0.5;
        const y = (last.clientY - r.top) / r.height - 0.5;
        current.style.setProperty('--rx', `${(-y * 6).toFixed(2)}deg`);
        current.style.setProperty('--ry', `${(x * 8).toFixed(2)}deg`);
        current.classList.add('is-tilting');
      });
    },
    { passive: true }
  );
  document.addEventListener('pointerleave', () => {
    reset(current);
    current = null;
  });
}
