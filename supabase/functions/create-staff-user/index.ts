/**
 * Edge Function : créer une secrétaire ou un associé (ADMIN only).
 * Secrets : SUPABASE_SERVICE_ROLE_KEY (auto), JWT vérifié via Authorization.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return new Response(JSON.stringify({ error: 'Non authentifié' }), { status: 401, headers: cors });

    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: me, error: meErr } = await userClient.rpc('gsm_me');
    if (meErr || me?.user?.role !== 'ADMIN') {
      return new Response(JSON.stringify({ error: 'Réservé aux administrateurs' }), { status: 403, headers: cors });
    }

    const body = await req.json();
    const role = body.role === 'ASSOCIE' ? 'ASSOCIE' : body.role === 'SECRETAIRE' ? 'SECRETAIRE' : '';
    if (!role || !body.password || !(body.email || body.username) || !body.name) {
      return new Response(JSON.stringify({ error: 'Champs invalides' }), { status: 400, headers: cors });
    }
    const email = String(body.email || body.username).trim();
    const mustChange = role !== 'ASSOCIE';
    const admin = createClient(url, service);
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: String(body.password),
      email_confirm: true,
      user_metadata: { name: body.name, role, must_change_password: mustChange },
    });
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 400, headers: cors });
    await admin.from('profiles').upsert({
      id: data.user!.id,
      name: body.name,
      email,
      role,
      status: 'active',
      must_change_password: mustChange,
    });
    return new Response(JSON.stringify({ id: data.user!.id }), { status: 201, headers: { ...cors, 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e?.message || e) }), { status: 500, headers: cors });
  }
});
