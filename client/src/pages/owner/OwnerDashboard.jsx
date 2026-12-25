import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Briefcase, ChevronDown, Crown, FileDown, Loader2, LogOut, Sparkles, Wallet, X } from 'lucide-react';
import { buildTeacherReportPath, generateReportPdf } from '../../utils/reportPdf';
import '@fontsource/poppins/400.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/poppins/800.css';
import '../../styles/owner.css';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import Logo from '../../components/shared/Logo';
import { initials } from '../../logic/ownerDashboard';

const reduceMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ---------- format ---------- */
function money(n) {
  const v = Math.round(Number(n) || 0);
  return `${Math.abs(v).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} DH`;
}
function signedMoney(n) {
  return `${Number(n) < 0 ? '− ' : ''}${money(n)}`;
}
function longDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}
function periodLabel(today) {
  const [y, m, d] = String(today).split('-').map(Number);
  const month = new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return d === 1 ? `le 1er ${month}` : `du 1er au ${d} ${month}`;
}

/* ---------- chiffres qui comptent (0 → valeur en 0,9 s) ---------- */
function Count({ value, format = money }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(reduceMotion ? target : 0);
  const ref = useRef(null);
  useEffect(() => {
    if (reduceMotion) {
      setShown(target);
      return undefined;
    }
    let raf;
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      const t0 = performance.now();
      const tick = (now) => {
        const p = Math.min(1, (now - t0) / 900);
        setShown(target * (1 - Math.pow(1 - p, 3)));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) {
      run();
      return () => cancelAnimationFrame(raf);
    }
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && run(), { threshold: 0.2 });
    io.observe(el);
    // Sécurité : jamais de chiffre caché
    const safety = setTimeout(() => setShown((s) => (started ? s : target)), 2500);
    return () => {
      io.disconnect();
      clearTimeout(safety);
      cancelAnimationFrame(raf);
    };
  }, [target]);
  return <span ref={ref} className="tnum">{format(shown)}</span>;
}

/* ---------- apparition au défilement (une seule fois) ---------- */
function useReveal(dep) {
  useEffect(() => {
    const root = document.querySelector('.owner-page');
    if (!root) return undefined;
    const els = [...root.querySelectorAll('.reveal:not(.in)')];
    if (!els.length) return undefined;
    if (reduceMotion || !('IntersectionObserver' in window)) {
      els.forEach((e) => e.classList.add('in'));
      return undefined;
    }
    root.classList.add('anim-ready');
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.12 }
    );
    els.forEach((e) => io.observe(e));
    const safety = setTimeout(() => els.forEach((e) => e.classList.add('in')), 4000);
    return () => {
      io.disconnect();
      clearTimeout(safety);
    };
  }, [dep]);
}

/* ---------- décor ---------- */
function Leaves() {
  return (
    <div className="ow-leaves" aria-hidden="true">
      <span className="lf lf1" />
      <span className="lf lf2" />
      <span className="lf lf3" />
      <span className="lf lf4" />
      <span className="lf lf5" />
    </div>
  );
}

function Confetti({ burst }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        i,
        x: Math.round((Math.random() - 0.5) * 340),
        y: Math.round(-80 - Math.random() * 160),
        r: Math.round(Math.random() * 360),
        c: ['#c9a7f0', '#a855f7', '#6224a2', '#ffffff'][i % 4],
        d: (Math.random() * 0.25).toFixed(2),
      })),
    // nouvelles positions à chaque salve
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [burst]
  );
  if (reduceMotion || !burst) return null;
  return (
    <div className="ow-confetti" aria-hidden="true" key={burst}>
      {pieces.map((p) => (
        <span
          key={p.i}
          style={{ '--x': `${p.x}px`, '--y': `${p.y}px`, '--r': `${p.r}deg`, '--c': p.c, animationDelay: `${p.d}s` }}
        />
      ))}
    </div>
  );
}

/* ---------- donut ---------- */
const PART_COLORS = { gain: '#7c3aed', salaries: '#2563eb', out: '#dc2626' };
function Donut({ parts, keepPer100 }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const R = 70;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="ow-donut">
      <svg viewBox="0 0 180 180" role="img" aria-label={`Sur 100 DH, il te reste ${keepPer100} DH`}>
        <circle cx="90" cy="90" r={R} className="track" />
        {parts.map((p) => {
          const len = (p.value / total) * C;
          const el = (
            <circle
              key={p.key}
              cx="90"
              cy="90"
              r={R}
              className="seg"
              stroke={PART_COLORS[p.key]}
              style={{ '--len': len, '--off': -acc, '--C': C }}
            />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="ow-donut-center">
        <small>Sur 100 DH,</small>
        <strong className="tnum">{keepPer100} DH</strong>
        <small>il te reste</small>
      </div>
    </div>
  );
}

function Ring({ pct, children }) {
  const R = 30;
  const C = 2 * Math.PI * R;
  return (
    <div className="ow-ring">
      <svg viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r={R} className="track" />
        <circle cx="36" cy="36" r={R} className="fill" style={{ '--C': C, '--len': (pct / 100) * C }} />
      </svg>
      <span className="ow-ring-in">{children}</span>
    </div>
  );
}

/* ---------- fenêtre détail ---------- */
function DetailSheet({ open, title, tone, items, total, onClose }) {
  const closeRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="ow-sheet-backdrop" onClick={onClose} role="presentation">
      <div className={`ow-sheet tone-${tone}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="ow-sheet-head">
          <h3>{title}</h3>
          <button ref={closeRef} type="button" className="ow-icon-btn" onClick={onClose} aria-label="Fermer">
            <X size={20} />
          </button>
        </div>
        {items.length === 0 ? (
          <p className="ow-muted">Rien pour ce jour.</p>
        ) : (
          <ul className="ow-list">
            {items.map((it, i) => (
              <li key={i}>
                <span>
                  <strong>{it.label}</strong>
                  <small>{it.sub}</small>
                </span>
                <b className="tnum">{money(it.amount)}</b>
              </li>
            ))}
          </ul>
        )}
        <div className="ow-sheet-total">
          <span>Total</span>
          <b className="tnum">{money(total)}</b>
        </div>
      </div>
    </div>
  );
}

/* ---------- page ---------- */
export default function OwnerDashboard() {
  const { user, logout } = useAuth();
  const [pdfBusy, setPdfBusy] = useState(null);
  const [pdfErr, setPdfErr] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [which, setWhich] = useState('today');
  const [sheet, setSheet] = useState(null);
  const [burst, setBurst] = useState(0);
  const gainRef = useRef(null);

  const load = useCallback(() => {
    setErr(null);
    api('/owner/dashboard')
      .then(setData)
      .catch((e) => setErr(e.message || 'Chargement impossible'));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useReveal(data);

  const downloadPdf = useCallback(
    (p) => {
      if (!data) return;
      setPdfErr('');
      setPdfBusy(p.id);
      generateReportPdf(buildTeacherReportPath(p.id, data.month))
        .catch((e) => setPdfErr(e.message || 'PDF impossible'))
        .finally(() => setPdfBusy(null));
    },
    [data],
  );

  // Confettis quand le bloc « gagné » apparaît
  useEffect(() => {
    if (!data || data.monthly.gain <= 0 || reduceMotion) return undefined;
    const el = gainRef.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((en) => {
      if (en.some((e) => e.isIntersecting)) {
        setBurst((b) => b + 1);
        io.disconnect();
      }
    }, { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [data]);

  const first = String(data?.name || user?.name || '').trim().split(/\s+/)[0] || 'toi';

  if (!data) {
    return (
      <div className="owner-page">
        <Leaves />
        <div className="ow-loading" role="status">
          {err ? (
            <>
              <p>{err}</p>
              <button type="button" className="ow-btn" onClick={load}>Réessayer</button>
            </>
          ) : (
            <>
              <div className="ow-loading-leaves" aria-hidden="true"><span /><span /><span /></div>
              <p>On calcule…</p>
            </>
          )}
        </div>
      </div>
    );
  }

  const day = data.days[which];
  const m = data.monthly;
  const loss = m.gain < 0;

  return (
    <div className="owner-page" lang="fr" dir="ltr">
      <Leaves />
      <main className="ow-wrap">
        {/* 1. En-tête */}
        <header className="ow-head">
          <div className="ow-logo"><Logo size={52} /></div>
          <h1 className="ow-hello">
            Salut {first} <span className="wave" aria-hidden="true">👋</span>
          </h1>
          <button type="button" className="ow-icon-btn ow-logout" onClick={logout} aria-label="Se déconnecter">
            <LogOut size={20} />
          </button>
        </header>

        {/* 2. Aujourd'hui */}
        <section className="ow-today leaf-xl reveal" aria-labelledby="ow-today-title">
          <div className="ow-today-top">
            <div>
              <h2 id="ow-today-title">{which === 'today' ? 'Aujourd’hui' : 'Hier'}</h2>
              <p className="ow-date">{longDate(which === 'today' ? data.today : data.yesterday)}</p>
            </div>
            <div className="ow-mini-leaves" aria-hidden="true"><i /><i /><i /></div>
          </div>
          <div className={`ow-switch ${which}`} role="tablist" aria-label="Jour">
            <span className="pill" aria-hidden="true" />
            <button type="button" role="tab" aria-selected={which === 'today'} onClick={() => setWhich('today')}>Aujourd’hui</button>
            <button type="button" role="tab" aria-selected={which === 'yesterday'} onClick={() => setWhich('yesterday')}>Hier</button>
          </div>
          <div className="ow-today-grid">
            <button type="button" className="ow-tile leaf-s tile-in reveal" onClick={() => setSheet('in')}>
              <span className="ow-tile-label"><ArrowDownLeft size={18} /> Entré {which === 'today' ? 'aujourd’hui' : 'hier'}</span>
              <span className="ow-tile-value"><Count key={`in-${which}`} value={day.entered} /></span>
              <span className="ow-tile-link">Voir qui a payé →</span>
            </button>
            <button type="button" className="ow-tile leaf-s tile-out reveal" onClick={() => setSheet('out')}>
              <span className="ow-tile-label"><ArrowUpRight size={18} /> Sorti {which === 'today' ? 'aujourd’hui' : 'hier'}</span>
              <span className="ow-tile-value"><Count key={`out-${which}`} value={day.out} /></span>
              <span className="ow-tile-link">Voir les dépenses →</span>
            </button>
            <div className={`ow-tile leaf-s tile-rest reveal ${day.rest < 0 ? 'neg' : 'pos'}`}>
              <span className="ow-tile-label"><Wallet size={18} /> Reste en caisse</span>
              <span className="ow-tile-value big"><Count key={`rest-${which}`} value={day.rest} format={signedMoney} /></span>
              <span className="ow-tile-note">Entré − Sorti</span>
            </div>
          </div>
        </section>

        {/* 3. Ce mois-ci */}
        <section className="ow-card leaf-l reveal" aria-labelledby="ow-month-title">
          <h2 id="ow-month-title" className="ow-h2">Ce mois-ci</h2>
          <p className="ow-muted">{periodLabel(data.today)}</p>
          <div className={`ow-month ${m.showDonut ? '' : 'no-donut'}`}>
            {m.showDonut && <Donut parts={m.parts} keepPer100={m.keepPer100} />}
            <div className="ow-month-grid">
              <div className="ow-box leaf-s box-in reveal">
                <span className="ow-box-ic leaf-xs"><ArrowDownLeft size={18} /></span>
                <span className="ow-box-label">Entré</span>
                <span className="ow-box-value"><Count value={m.entered} /></span>
              </div>
              <div className="ow-box leaf-s box-out reveal">
                <span className="ow-box-ic leaf-xs"><ArrowUpRight size={18} /></span>
                <span className="ow-box-label">Sorti (charges)</span>
                <span className="ow-box-value"><Count value={m.out} /></span>
              </div>
              <div className="ow-box leaf-s box-sal reveal">
                <span className="ow-box-ic leaf-xs"><Briefcase size={18} /></span>
                <span className="ow-box-label">Salaires</span>
                <span className="ow-box-value"><Count value={m.salaries} /></span>
              </div>
              <div className={`ow-box leaf-s box-gain reveal ${loss ? 'neg' : ''}`}>
                <span className="ow-box-ic leaf-xs"><Sparkles size={18} /></span>
                <span className="ow-box-label">{loss ? 'Perdu' : 'Gagné'}</span>
                <span className="ow-box-value"><Count value={m.gain} format={signedMoney} /></span>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Combien tu as gagné */}
        <section className="ow-gain-wrap reveal" aria-labelledby="ow-gain-title">
          <h2 id="ow-gain-title" className="ow-h2 center">Combien tu as gagné ce mois-ci ?</h2>
          <div
            ref={gainRef}
            className={`ow-gain leaf-xl tilt-3d ${loss ? 'loss' : ''}`}
            onClick={() => !loss && setBurst((b) => b + 1)}
            role={loss ? undefined : 'button'}
            tabIndex={loss ? undefined : 0}
            onKeyDown={(e) => !loss && (e.key === 'Enter' || e.key === ' ') && setBurst((b) => b + 1)}
            aria-label={loss ? undefined : 'Lancer des confettis'}
          >
            {!loss && <Crown className="ow-crown" size={44} aria-hidden="true" />}
            <span className="ow-gain-label">{loss ? 'Ce mois-ci, tu es en perte' : 'Ton total'}</span>
            <span className="ow-gain-value"><Count value={m.gain} format={signedMoney} /></span>
            {!loss && <span className="ow-shine" aria-hidden="true" />}
            {!loss && <Confetti burst={burst} />}
          </div>
          <div className="ow-calc">
            <span><b className="tnum">{money(m.entered)}</b> entré</span>
            <span>− <b className="tnum">{money(m.out)}</b> charges</span>
            <span>− <b className="tnum">{money(m.salaries)}</b> salaires</span>
            <span>= <b className="tnum">{signedMoney(m.gain)}</b></span>
          </div>
          <details className="ow-how">
            <summary>Comment c’est calculé ? <ChevronDown size={16} /></summary>
            <ul>
              <li><b>Entré</b> : les paiements des élèves et les frais d’inscription reçus ce mois-ci.</li>
              <li><b>Charges</b> : les dépenses notées dans la Case des charges ce mois-ci.</li>
              <li><b>Salaires</b> : la part des profs sur l’argent reçu ce mois-ci (payée ou pas encore).</li>
              <li><b>Gagné</b> = Entré − Charges − Salaires. Un salaire n’est jamais compté deux fois.</li>
            </ul>
          </details>
        </section>

        {/* 5. Équipe */}
        {data.team.length > 0 && (
          <section className="ow-team-wrap reveal" aria-labelledby="ow-team-title">
            <h2 id="ow-team-title" className="ow-h2">Tes profs ce mois-ci</h2>
            {pdfErr && <p className="ow-pdf-err" role="alert">{pdfErr}</p>}
            <div className="ow-team">
              {data.team.map((p) => (
                <article key={p.id} className="ow-person leaf-m reveal">
                  <div className="ow-person-top">
                    <Ring pct={p.pct}>{initials(p.name)}</Ring>
                    <div className="ow-person-id">
                      <strong>{p.name}</strong>
                      <small>{p.paid} élève{p.paid > 1 ? 's' : ''} sur {p.enrolled} ont payé · {p.pct} %</small>
                      <div className="ow-bar" aria-hidden="true"><i style={{ '--w': `${p.pct}%` }} /></div>
                    </div>
                    <button
                      type="button"
                      className="ow-pdf-btn"
                      onClick={() => downloadPdf(p)}
                      disabled={pdfBusy === p.id}
                      aria-label={`Télécharger le PDF de ${p.name}`}
                      title="Télécharger le PDF (élèves + salaire)"
                    >
                      {pdfBusy === p.id ? <Loader2 size={18} className="spin" /> : <FileDown size={18} />}
                      <span>PDF</span>
                    </button>
                  </div>
                  <div className="ow-person-row r-in"><span>A rapporté</span><b className="tnum">{money(p.brought)}</b></div>
                  <div className="ow-person-row r-sal"><span>Son salaire</span><b className="tnum">{money(p.salary)}</b></div>
                  <div className="ow-person-row r-keep"><span>Reste pour nous</span><b className="tnum">{money(p.keep)}</b></div>
                </article>
              ))}
            </div>
          </section>
        )}
      </main>

      <DetailSheet
        open={sheet === 'in'}
        tone="in"
        title={`Qui a payé ${which === 'today' ? 'aujourd’hui' : 'hier'}`}
        items={day.inList}
        total={day.entered}
        onClose={() => setSheet(null)}
      />
      <DetailSheet
        open={sheet === 'out'}
        tone="out"
        title={`Dépenses ${which === 'today' ? 'd’aujourd’hui' : 'd’hier'}`}
        items={day.outList}
        total={day.out}
        onClose={() => setSheet(null)}
      />
    </div>
  );
}
