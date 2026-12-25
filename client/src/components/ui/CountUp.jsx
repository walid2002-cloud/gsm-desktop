import React, { useEffect, useRef, useState } from 'react';

const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Le nombre défile rapidement depuis 0 à l'arrivée des données (0,7 s),
 * puis de l'ancienne valeur vers la nouvelle quand il change.
 */
export default function CountUp({ value, format = (n) => String(Math.round(n)), duration = 700 }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(reduceMotion ? target : 0);
  const fromRef = useRef(reduceMotion ? target : 0);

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
