#!/usr/bin/env bash
# Export JSON GSM depuis Supabase (RPC gsm_export_backup, compte ADMIN).
# Écrit HORS du dépôt Git — défaut : ~/Documents/gsm-backups/
#
#   source .env.gsm-local-secrets   # local only
#   ./scripts/supabase/export-backup.sh
set -euo pipefail

OUT_DIR="${GSM_BACKUP_DIR:-$HOME/Documents/gsm-backups}"
mkdir -p "$OUT_DIR"

: "${SUPABASE_URL:?SUPABASE_URL requis}"
: "${VITE_SUPABASE_ANON_KEY:?VITE_SUPABASE_ANON_KEY requis}"
EMAIL="${GSM_BACKUP_EMAIL:-${GSM_USER_ADMIN_ADMIN_EMAIL:-}}"
PASS="${GSM_BACKUP_PASSWORD:-${GSM_USER_ADMIN_ADMIN_PASSWORD:-}}"
: "${EMAIL:?email admin requis (GSM_BACKUP_EMAIL)}"
: "${PASS:?mot de passe admin requis (GSM_BACKUP_PASSWORD)}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/gsm-supabase-backup-$STAMP.json"
TMP="$(mktemp)"

# JWT admin
curl -sS -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d "$(python3 -c 'import json,os; print(json.dumps({"email":os.environ["EMAIL"],"password":os.environ["PASS"]}))' )" \
  -o "$TMP"
TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["access_token"])' "$TMP")"

EMAIL="$EMAIL" PASS="$PASS" curl -sS -X POST "$SUPABASE_URL/rest/v1/rpc/gsm_export_backup" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}' \
  -o "$OUT"

python3 - "$OUT" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1])
d=json.load(open(p))
if not isinstance(d, dict) or 'tables' not in d:
  raise SystemExit(f'Backup invalide: {str(d)[:200]}')
print('OK', p, 'tables=', len(d.get('tables') or {}))
PY

rm -f "$TMP"
ls -1t "$OUT_DIR"/gsm-supabase-backup-*.json 2>/dev/null | tail -n +31 | while read -r f; do rm -f "$f"; done
echo "Backup écrit : $OUT (hors GitHub)"
