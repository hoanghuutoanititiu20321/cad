#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/var/www/formcad"
ENV_FILE="$APP_DIR/.env.production"
BACKUP_DIR="/var/backups/formcad"

echo "=== [1/4] Cai dat & khoi tao PostgreSQL 16 (neu chua co) ==="
if ! command -v psql >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y postgresql postgresql-contrib
fi
systemctl enable postgresql
systemctl start postgresql

mkdir -p "$APP_DIR" "$BACKUP_DIR"

NEW_CREDENTIALS_PRINT=""
if [ ! -f "$ENV_FILE" ]; then
  DB_PASS="$(openssl rand -hex 20)"
  ADMIN_PASS="FormCAD@$(openssl rand -hex 4)"
  ADMIN_MAIL="admin@formcad.vn"

  su - postgres -c "psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='formcad_user'\"" | grep -q 1 || \
    su - postgres -c "psql -c \"CREATE USER formcad_user WITH PASSWORD '${DB_PASS}';\""
  su - postgres -c "psql -c \"ALTER USER formcad_user WITH PASSWORD '${DB_PASS}';\""

  su - postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='formcad'\"" | grep -q 1 || \
    su - postgres -c "psql -c \"CREATE DATABASE formcad OWNER formcad_user;\""
  su - postgres -c "psql -c \"GRANT ALL PRIVILEGES ON DATABASE formcad TO formcad_user;\""

  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
DATABASE_URL=postgresql://formcad_user:${DB_PASS}@127.0.0.1:5432/formcad
ADMIN_EMAIL=${ADMIN_MAIL}
ADMIN_PASSWORD=${ADMIN_PASS}
EOF
  chmod 600 "$ENV_FILE"

  NEW_CREDENTIALS_PRINT="ADMIN_EMAIL: ${ADMIN_MAIL}
ADMIN_PASSWORD: ${ADMIN_PASS}"
else
  echo "-> Da co file $ENV_FILE, giu nguyen cau hinh Database & Admin."
fi

echo "=== [2/4] Thiet lap Backup PostgreSQL tu dong hang ngay (03:00) ==="
cat > /etc/cron.daily/formcad-pg-backup <<'CRONEOF'
#!/usr/bin/env bash
set -euo pipefail
mkdir -p /var/backups/formcad
STAMP=$(date +%Y%m%d-%H%M)
su - postgres -c "pg_dump formcad" | gzip > "/var/backups/formcad/formcad-${STAMP}.sql.gz"
find /var/backups/formcad -name "formcad-*.sql.gz" -mtime +14 -delete
CRONEOF
chmod +x /etc/cron.daily/formcad-pg-backup

echo "=== [3/4] Giai nen ma nguon moi & Build Next.js ==="
cp "$ENV_FILE" /tmp/formcad.env.bak
find "$APP_DIR" -mindepth 1 -maxdepth 1 ! -name ".env.production" ! -name "node_modules" -exec rm -rf {} +
tar -xzf /root/cad.tar.gz -C "$APP_DIR"
cp /tmp/formcad.env.bak "$ENV_FILE"
rm -f /tmp/formcad.env.bak

cd "$APP_DIR"
npm ci
set -a
source "$ENV_FILE"
set +a
npm run build

echo "=== [4/4] Khoi dong lai FormCAD (PM2) ==="
pm2 delete formcad || true
pm2 start npm --name "formcad" -- start
pm2 save

echo ""
echo "========================================================"
echo "  DEPLOY FORMCAD SAAS THANH CONG! https://formcad.vn"
echo "========================================================"
if [ -n "$NEW_CREDENTIALS_PRINT" ]; then
  echo ""
  echo ">>> THONG TIN DANG NHAP ADMIN LAN DAU (HAY LUU LAI!):"
  echo "$NEW_CREDENTIALS_PRINT"
  echo ">>> Trang quan tri: https://formcad.vn/admin"
  echo ""
fi
