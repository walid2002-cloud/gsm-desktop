#!/usr/bin/env bash
# Restaure un backup JSON sur une BASE DE TEST uniquement.
# Refuse si SUPABASE_URL contient le projet prod (GSM_PROJECT_REF) sauf FORCE_PROD_RESTORE=1.
# Usage :
#   export SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=…   # projet TEST
#   ./scripts/supabase/restore-backup-to-test.sh ~/Documents/gsm-backups/gsm-supabase-backup-….json
set -euo pipefail

FILE="${1:?chemin backup JSON requis}"
: "${SUPABASE_URL:?}"
: "${SUPABASE_SERVICE_ROLE_KEY:?}"

PROD_REF="${GSM_PROJECT_REF:-qyfpyzcnwvsvchnoxmam}"
if [[ "$SUPABASE_URL" == *"$PROD_REF"* && "${FORCE_PROD_RESTORE:-}" != "1" ]]; then
  echo "REFUS : URL pointe vers le projet prod ($PROD_REF)."
  echo "Utilisez un projet Supabase de test, ou FORCE_PROD_RESTORE=1 en connaissance de cause."
  exit 2
fi

node "$(dirname "$0")/restore-backup-json.cjs" "$FILE"
echo "Restore terminé sur $SUPABASE_URL"
