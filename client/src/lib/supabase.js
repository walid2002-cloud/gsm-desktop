import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL || '';
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

/** true si l’UI parle à Supabase (prod Netlify / dev web Supabase). */
export const isSupabaseMode = Boolean(url && anon);

if (import.meta.env.PROD && !isSupabaseMode) {
  console.warn('[gsm] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY manquants — mode API Express local uniquement.');
}

export const supabase = isSupabaseMode
  ? createClient(url, anon, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
