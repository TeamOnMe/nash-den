#!/usr/bin/env python3
"""Напоминание по календарю «Наш день».

Утро (до 14:00 МСК) — план на сегодня.
Вечер — итоги: кто что отметил и что осталось.
Пустой вывод = сообщение не отправляется.
"""

import sqlite3
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

DB = "/var/lib/nash-den/den.db"
LINK = "https://diantus.mooo.com/den/"
NAMES = {"tim": "Тимофей", "daria": "Дарья"}
MSK = ZoneInfo("Europe/Moscow")

MONTHS_GEN = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
]


def human_date(dt):
    return f"{dt.day} {MONTHS_GEN[dt.month - 1]}"


def load(day):
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=10)
    con.row_factory = sqlite3.Row
    items = con.execute(
        """SELECT id, kind, title, t FROM items WHERE d=?
           ORDER BY CASE kind WHEN 'meal' THEN 0 ELSE 1 END, COALESCE(t,'99:99'), pos, id""",
        (day,),
    ).fetchall()
    marks = {}
    for r in con.execute(
        "SELECT m.item_id, m.who FROM marks m JOIN items i ON i.id=m.item_id WHERE i.d=?", (day,)
    ):
        marks.setdefault(r["item_id"], set()).add(r["who"])
    con.close()
    return items, marks


def fmt_item(it):
    return f"{it['title']} в {it['t']}" if it["t"] else it["title"]


def morning(now):
    day = now.strftime("%Y-%m-%d")
    items, _ = load(day)
    if not items:
        return (
            f"🫶 Доброе утро! На сегодня ({human_date(now)}) плана пока нет.\n"
            f"Соберите его на пару минут: {LINK}"
        )
    meals = [i for i in items if i["kind"] == "meal"]
    works = [i for i in items if i["kind"] == "workout"]
    lines = [f"🫶 Доброе утро! План на сегодня, {human_date(now)}:"]
    if meals:
        lines.append("🍽 " + " · ".join(fmt_item(i) for i in meals))
    if works:
        lines.append("🏋️ " + " · ".join(fmt_item(i) for i in works))
    lines.append(f"Отмечайте выполненное: {LINK}")
    return "\n".join(lines)


def evening(now):
    day = now.strftime("%Y-%m-%d")
    items, marks = load(day)
    if not items:
        return ""
    total = len(items)
    done = {who: sum(1 for i in items if who in marks.get(i["id"], ())) for who in NAMES}
    lines = [f"🌙 Итоги дня, {human_date(now)}:"]
    for who, name in NAMES.items():
        lines.append(f"{name}: {done[who]} из {total}")
    rest = {}
    for i in items:
        miss = [NAMES[w] for w in NAMES if w not in marks.get(i["id"], ())]
        if miss:
            rest[i["title"]] = miss
    if not rest:
        lines.append("Всё отмечено — вы молодцы 🎉")
    else:
        lines.append("Не отмечено:")
        for title, who in rest.items():
            lines.append(f"— {title} ({', '.join(who)})")
    tomorrow = (now + timedelta(days=1)).strftime("%Y-%m-%d")
    t_items, _ = load(tomorrow)
    if not t_items:
        lines.append("")
        lines.append(f"На завтра плана нет — добавьте с вечера: {LINK}")
    return "\n".join(lines)


def main():
    now = datetime.now(MSK)
    mode = sys.argv[1] if len(sys.argv) > 1 else ("morning" if now.hour < 14 else "evening")
    try:
        text = morning(now) if mode == "morning" else evening(now)
    except Exception as exc:  # чтобы крон не падал молча
        print(f"⚠️ Календарь «Наш день»: не смог собрать напоминание ({exc}).")
        return
    if text:
        print(text)


if __name__ == "__main__":
    main()
