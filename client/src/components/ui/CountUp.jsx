import React, { useEffect, useRef, useState } from 'react';

const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Affiche le nombre tout de suite ; quand il change ensuite (données fraîches),
 * il défile de l'ancienne valeur vers la nouvelle.
 */
export default function CountUp({ value, format = (n) => String(Math.round(n)), duration = 600 }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(target);
  const fromRef = useRef(target);

  useEffect(() => {
    if (reduceMotion) {
      setShown(target);
      return undefined;
    }
    const from = fromRef.current;
    if (from === target) {
      setShown(target);
      return undefined;
    }
    const start = performance.now();
    let raf;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(from + (target - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      fromRef.current = target;
    };
  }, [target, duration]);

  return <>{format(shown)}</>;
}
