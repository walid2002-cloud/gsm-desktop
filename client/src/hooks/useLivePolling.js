import { useEffect, useRef } from 'react';

const IDLE_AFTER_MS = 10 * 60 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'];

/**
 * Rafraîchissement périodique uniquement si l'onglet est visible et utilisé récemment :
 * un écran laissé ouvert ne doit pas maintenir le serveur et la base en éveil (offres gratuites).
 * Au retour (onglet visible ou nouvelle interaction après inactivité), `fn` est rappelée tout de suite.
 */
export function useLivePolling(fn, intervalMs) {
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    let lastActivity = Date.now();
    const isLive = () => document.visibilityState === 'visible' && Date.now() - lastActivity < IDLE_AFTER_MS;
    const run = () => {
      Promise.resolve(fnRef.current()).catch(() => {});
    };

    const timer = setInterval(() => {
      if (isLive()) run();
    }, intervalMs);

    const onActivity = () => {
      const wasIdle = Date.now() - lastActivity >= IDLE_AFTER_MS;
      lastActivity = Date.now();
      if (wasIdle) run();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        lastActivity = Date.now();
        run();
      }
    };

    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, onActivity));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs]);
}
