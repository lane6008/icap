#!/usr/bin/env bash
# ICAP 发布脚本（低峰停服窗口 ≤10 分钟；镜像按版本号 tag，保留最近 5 版）。
# 用法: ./deploy.sh <version>   例: ./deploy.sh v1.0.0-rc1
set -euo pipefail
VERSION="${1:?需要版本号，例 ./deploy.sh v1.0.0}"
cd "$(dirname "$0")"

echo ">>> 发布 $VERSION"
# 1) 迁移前备份（expand-contract，回滚保底）
mkdir -p ../_db_backup
if [ -n "${PGSQL_HOST:-}" ]; then
  PGPASSWORD="${PGSQL_PASSWORD:-}" pg_dump -Fc -h "$PGSQL_HOST" -p "${PGSQL_PORT:-5432}" \
    -U "$PGSQL_USER" -d "${PGSQL_DATABASE:-ICAP_pg}" \
    -f "../_db_backup/ICAP_pg_${VERSION}_$(date +%Y%m%dT%H%M%S).dump"
fi

# 2) 应用迁移（幂等，向前兼容）
( cd ../packages/db && pnpm db:deploy )

# 3) 构建并打版本 tag
export ICAP_VERSION="$VERSION"
docker compose -f docker-compose.yml build
docker compose -f docker-compose.yml up -d

# 4) 结构/门禁断言
if [ -n "${PGSQL_HOST:-}" ]; then
  PGPASSWORD="${PGSQL_PASSWORD:-}" psql -h "$PGSQL_HOST" -p "${PGSQL_PORT:-5432}" \
    -U "$PGSQL_USER" -d "${PGSQL_DATABASE:-ICAP_pg}" -f sql/verify.sql
fi

echo ">>> 发布完成: $VERSION"
