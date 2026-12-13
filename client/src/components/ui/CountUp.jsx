import React, { useEffect, useRef, useState } from 'react';

const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Fait défiler un nombre de sa valeur précédente vers la nouvelle (≈0,9 s). */
export default function CountUp({ value, format = (n) => String(Math.round(n)), duration = 900 }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(reduceMotion ? target : 0);
  const fromRef = useRef(0);

  useEffect(() => {
    if (reduceMotion) {
      setShown(target);
      return undefined;
    }
    const from = fromRef.current;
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
