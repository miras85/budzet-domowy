#!/bin/bash
# ═══════════════════════════════════════════════════════════
# DOMOWYBUDZET - Codzienny lokalny backup bazy MySQL na Oracle
# Uruchamiany z crona na Oracle (np. 0 3 * * *).
# Dane dostępowe do bazy czyta z pliku .env aplikacji.
# ═══════════════════════════════════════════════════════════
set -euo pipefail

APP_DIR="/home/ubuntu/homebudget"
ENV_FILE="${APP_DIR}/.env"
BACKUP_DIR="/home/ubuntu/BudzetBackups"
LOG="${BACKUP_DIR}/backup.log"
RETENTION_DAYS=30

ts() { date '+%Y-%m-%d %H:%M:%S'; }
mkdir -p "$BACKUP_DIR"

if [ ! -f "$ENV_FILE" ]; then
    echo "[$(ts)] BŁĄD: brak pliku ${ENV_FILE}" >> "$LOG"
    exit 1
fi

# Wyciągnij dane połączenia z DATABASE_URL w .env (bez trzymania hasła w tym skrypcie)
read -r DB_USER DB_PASS DB_HOST DB_PORT DB_NAME < <(
    python3 - "$ENV_FILE" <<'PY'
import sys, urllib.parse
url = ""
with open(sys.argv[1], "r", encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if line.startswith("DATABASE_URL="):
            url = line.split("=", 1)[1].strip().strip('"').strip("'")
            break
if not url:
    sys.exit(1)
# Zamień schemat mysql+mysqlconnector:// na mysql:// dla urlparse
if "://" in url:
    url = "mysql://" + url.split("://", 1)[1]
p = urllib.parse.urlparse(url)
print(
    urllib.parse.unquote(p.username or ""),
    urllib.parse.unquote(p.password or ""),
    p.hostname or "localhost",
    p.port or 3306,
    (p.path or "").lstrip("/")
)
PY
)

if [ -z "$DB_USER" ] || [ -z "$DB_NAME" ]; then
    echo "[$(ts)] BŁĄD: nie udało się odczytać DATABASE_URL z ${ENV_FILE}" >> "$LOG"
    exit 1
fi

DATE_STAMP=$(date '+%Y%m%d_%H%M%S')
TMP_FILE="${BACKUP_DIR}/backup_${DATE_STAMP}.sql.gz.tmp"
OUT_FILE="${BACKUP_DIR}/backup_${DATE_STAMP}.sql.gz"
trap 'rm -f "$TMP_FILE"' EXIT

echo "[$(ts)] START backup bazy ${DB_NAME} -> ${OUT_FILE}" >> "$LOG"

MYSQL_PWD="$DB_PASS" mysqldump \
    --host="$DB_HOST" \
    --port="$DB_PORT" \
    --user="$DB_USER" \
    --single-transaction \
    --quick \
    --routines \
    --triggers \
    --no-tablespaces \
    "$DB_NAME" | gzip -c > "$TMP_FILE"

if [ ! -s "$TMP_FILE" ]; then
    echo "[$(ts)] BŁĄD: plik backupu jest pusty" >> "$LOG"
    exit 1
fi

mv "$TMP_FILE" "$OUT_FILE"
chmod 600 "$OUT_FILE"
SIZE=$(du -h "$OUT_FILE" | cut -f1)

# Retencja: usuń backupy starsze niż RETENTION_DAYS dni
REMOVED=$(find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'backup_*.sql' -o -name 'backup_*.sql.gz' \) -mtime +${RETENTION_DAYS} -print -delete | wc -l)
echo "[$(ts)] OK: zapisano ${OUT_FILE} (${SIZE}), usunięto starych: ${REMOVED}" >> "$LOG"
