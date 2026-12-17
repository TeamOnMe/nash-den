#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Резервная копия базы «Наш день».

База /var/lib/nash-den/den.db — единственная копия отметок за дни.
Копируем через sqlite3 .backup (безопасно при работающей службе),
кладём в /root/backups/nash-den/den-ГГГГ-ММ-ДД.db, храним 30 дней.
Запуск: крон 04:30 каждый день.
"""
import os, sqlite3, time

SRC = "/var/lib/nash-den/den.db"
DST_DIR = "/root/backups/nash-den"
KEEP_DAYS = 30

os.makedirs(DST_DIR, exist_ok=True)
day = time.strftime("%Y-%m-%d")
dst = os.path.join(DST_DIR, "den-%s.db" % day)
tmp = dst + ".tmp"

src = sqlite3.connect("file:%s?mode=ro" % SRC, uri=True)
out = sqlite3.connect(tmp)
src.backup(out)
out.close()
src.close()
os.replace(tmp, dst)

# проверка, что копия читается и в ней есть данные
chk = sqlite3.connect(dst)
n = chk.execute("select count(*) from items").fetchone()[0]
chk.close()

# чистим старые
now = time.time()
removed = 0
for f in os.listdir(DST_DIR):
    p = os.path.join(DST_DIR, f)
    if f.endswith(".db") and now - os.path.getmtime(p) > KEEP_DAYS * 86400:
        os.remove(p)
        removed += 1

print("backup=%s entries=%d removed=%d size=%d" % (dst, n, removed, os.path.getsize(dst)))
