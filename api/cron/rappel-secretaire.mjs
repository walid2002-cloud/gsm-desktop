/**
 * Rappel WhatsApp quotidien à la secrétaire : élèves à encaisser.
 *
 * Déclenché par Vercel Cron (voir vercel.json) vers 12h, heure du Maroc.
 * Envoi via CallMeBot (gratuit) : la secrétaire doit d'abord activer le bot
 * depuis son WhatsApp pour obtenir une clé (apikey).
 *
 * Variables d'environnement Vercel (Production) :
 *   SUPABASE_SERVICE_ROLE_KEY   clé service Supabase (secrète, serveur uniquement)
 *   SUPABASE_URL                (facultatif, sinon VITE_SUPABASE_URL)
 *   SECRETARY_WHATSAPP          numéro au format international, ex. +2126XXXXXXXX
 *   CALLMEBOT_APIKEY            clé reçue du bot CallMeBot
 *   CRON_SECRET                 secret partagé ; Vercel l'envoie automatiquement au cron
 *   APP_URL                     (facultatif) ex. https://gsmmedia.space
 *
 * Test manuel sans envoi :
 *   curl -H "Authorization: Bearer $CRON_SECRET" "https://gsmmedia.space/api/cron/rappel-secretaire?dry=1"
 */
import { createClient } from '@supabase/supabase-js';
import { computeFollowUp } from '../../client/src/logic/followUp.js';

const MAX_LINES = 15;

function moroccoToday() {
  // Date du jour à Casablanca (AAAA-MM-JJ), indépendamment du fuseau du serveur.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function dh(n) {
  return `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/ /g, ' ')} DH`;
}

function buildMessage(follow, appUrl) {
  const late = follow.claim || [];
  const today = follow.today || [];
  const all = [...late, ...today];
  const total = all.reduce((s, r) => s + Number(r.remaining_amount || 0), 0);

  if (all.length === 0) {
    return '✅ GSM — Rappel du jour\nAucun élève à encaisser aujourd’hui. Bon travail !';
  }

  const lines = [
    '🔔 GSM — Rappel du jour',
    `${all.length} élève(s) à encaisser · ${dh(total)} au total`,
    `• ${late.length} en retard (à réclamer)`,
    `• ${today.length} avec échéance aujourd’hui`,
    '',
  ];
  for (const r of all.slice(0, MAX_LINES)) {
    const tag = r.alertStatus === 'late' ? `${r.days_late} j de retard` : 'aujourd’hui';
    lines.push(`- ${r.full_name} (${r.level_name || '—'}) : ${dh(r.remaining_amount)} · ${tag}`);
  }
  if (all.length > MAX_LINES) lines.push(`… et ${all.length - MAX_LINES} autre(s).`);
  lines.push('', `👉 Ouvrez GSM et cliquez sur « Encaisser » : ${appUrl}/sec`);
  return lines.join('\n');
}

async function loadRows(supabase) {
  const [subs, students, levels, payments, logs] = await Promise.all([
    supabase
      .from('subscriptions')
      .select(
        'id, student_id, level_id, total_price, start_date, due_date, status, payment_status, billing_rule, first_payment_override, billing_period_start'
      )
      .eq('status', 'active'),
    supabase.from('students').select('id, full_name, student_phone, parent_phone, status, continuation_status, level_id'),
    supabase.from('levels').select('id, name'),
    supabase.from('payments').select('subscription_id, amount, payment_date'),
    supabase
      .from('payment_call_logs')
      .select('id, student_id, due_date, status, call_date, note')
      .order('id', { ascending: false }),
  ]);
  for (const r of [subs, students, levels, payments, logs]) {
    if (r.error) throw new Error(r.error.message);
  }
  return {
    subs: subs.data,
    students: students.data,
    levels: levels.data,
    payments: payments.data,
    logs: logs.data,
  };
}

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    res.status(401).json({ error: 'Non autorisé' });
    return;
  }

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const phone = process.env.SECRETARY_WHATSAPP;
  const apikey = process.env.CALLMEBOT_APIKEY;
  const appUrl = String(process.env.APP_URL || 'https://gsmmedia.space').replace(/\/$/, '');
  const dry = new URL(req.url, 'http://x').searchParams.get('dry') === '1';

  if (!url || !key) {
    res.status(500).json({ error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants' });
    return;
  }

  try {
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const follow = computeFollowUp(await loadRows(supabase), moroccoToday());
    const text = buildMessage(follow, appUrl);

    if (dry) {
      res.status(200).json({ dry: true, counts: follow.counts, text });
      return;
    }
    if (!phone || !apikey) {
      res.status(500).json({ error: 'SECRETARY_WHATSAPP / CALLMEBOT_APIKEY manquants', text });
      return;
    }

    const api = new URL('https://api.callmebot.com/whatsapp.php');
    api.searchParams.set('phone', phone);
    api.searchParams.set('apikey', apikey);
    api.searchParams.set('text', text);
    const r = await fetch(api);
    const body = await r.text();
    if (!r.ok) {
      res.status(502).json({ error: 'Envoi CallMeBot refusé', status: r.status });
      return;
    }
    res.status(200).json({ sent: true, counts: follow.counts, callmebot: body.slice(0, 200) });
  } catch (e) {
    res.status(500).json({ error: String(e?.message || e) });
  }
}
