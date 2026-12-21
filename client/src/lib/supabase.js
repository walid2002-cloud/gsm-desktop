import { createClient } from '@supabase/supabase-js';

const viteEnv = import.meta.env || {};
const nodeEnv = globalThis.process?.env || {};
const url = viteEnv.VITE_SUPABASE_URL || nodeEnv.VITE_SUPABASE_URL || '';
const anon = viteEnv.VITE_SUPABASE_ANON_KEY || nodeEnv.VITE_SUPABASE_ANON_KEY || '';

export const supabaseUrl = url;
export const supabaseAnonKey = anon;

/** true si l’UI parle à Supabase (prod Netlify / dev web Supabase). */
export const isSupabaseMode = Boolean(url && anon);

if (viteEnv.PROD && !isSupabaseMode) {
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
