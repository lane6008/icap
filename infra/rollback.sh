#!/usr/bin/env bash
# 回滚：改回上一镜像版本号 tag，docker compose up -d（分钟级）。
# 用法: ./rollback.sh <prev_version>   例: ./rollback.sh v1.0.0-rc1
set -euo pipefail
VERSION="${1:?需要回滚到的版本号}"
cd "$(dirname "$0")"
echo ">>> 回滚到 $VERSION"
export ICAP_VERSION="$VERSION"
docker compose -f docker-compose.yml up -d
echo ">>> 回滚完成（数据层采用 expand-contract，旧版本兼容新结构）"
