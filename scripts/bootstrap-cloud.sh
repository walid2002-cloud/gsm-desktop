#!/usr/bin/env bash
# Prépare GSM cloud une fois les variables locales définies (NE PAS coller dans le chat).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

need() { [[ -n "${!1:-}" ]] || { echo "Manquant: $1"; exit 2; }; }

need SUPABASE_URL
need SUPABASE_SERVICE_ROLE_KEY
need SUPABASE_DB_URL
need VITE_SUPABASE_URL
need VITE_SUPABASE_ANON_KEY
need GSM_AUTH_USERS

echo "==> Seed config depuis SQLite (profs/tarifs, 0 élève)"
npm run supabase:seed-config -- --apply

echo "==> Création des 3 comptes Auth"
npm run supabase:create-users

echo "==> Build client"
npm run build:client

echo "==> Prêt pour Netlify (définir VITE_* dans l’UI Netlify puis deploy)"
echo "    npx netlify deploy --prod --dir=client/dist"
echo "OK — vérifiez Table Editor: students/payments/charges = 0"
