#!/usr/bin/env bash
# Выкладка «Наш день» на сервер. Запуск: bash /root/projects/nash-den/deploy.sh
set -euo pipefail

SRC="/root/projects/nash-den"
DST="/opt/nash-den"

mkdir -p "$DST/static" /var/lib/nash-den
install -m 644 "$SRC/main.py" "$DST/main.py"
install -m 644 "$SRC/remind.py" "$DST/remind.py"
rsync -a --delete --exclude '*.pyc' --exclude '__pycache__' "$SRC/static/" "$DST/static/"
systemctl restart nash-den.service
sleep 2
systemctl is-active --quiet nash-den.service && echo "nash-den: запущен" || { journalctl -u nash-den.service -n 30 --no-pager; exit 1; }
curl -fsS "http://127.0.0.1:8022/api/health" && echo " — health ok"
