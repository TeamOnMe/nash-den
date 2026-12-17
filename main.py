"""«Наш день» — совместный календарь тренировок и приёмов пищи.

Один общий день на двоих: Тимофей и Дарья отмечают выполненное со своих телефонов.
SQLite + FastAPI, статика рядом в ./static.
"""

import mimetypes
import os
import re
import secrets
import sqlite3
from datetime import datetime

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

DB = os.environ.get("DEN_DB", "/var/lib/nash-den/den.db")
TOKEN = os.environ.get("DEN_TOKEN", "")
BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")

mimetypes.add_type("application/manifest+json", ".webmanifest")

WHO = ("tim", "daria")
KINDS = ("meal", "workout")

RE_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RE_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def db():
    con = sqlite3.connect(DB, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA busy_timeout=5000")
    return con


def init():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    con = db()
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            d TEXT NOT NULL,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            t TEXT,
            pos INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS items_d ON items(d);
        CREATE TABLE IF NOT EXISTS marks(
            item_id INTEGER NOT NULL,
            who TEXT NOT NULL,
            at TEXT NOT NULL,
            PRIMARY KEY(item_id, who)
        );
        """
    )
    con.commit()
    con.close()


init()
app = FastAPI(title="Наш день", docs_url=None, redoc_url=None)


def auth(request: Request):
    given = request.query_params.get("k") or request.headers.get("X-Den-Key") or ""
    if not TOKEN or not secrets.compare_digest(given, TOKEN):
        raise HTTPException(status_code=401, detail="нет доступа")


def day_payload(con, d: str):
    rows = con.execute(
        """SELECT id, kind, title, t FROM items WHERE d=?
           ORDER BY CASE kind WHEN 'meal' THEN 0 ELSE 1 END, COALESCE(t,'99:99'), pos, id""",
        (d,),
    ).fetchall()
    marks = {}
    for r in con.execute(
        "SELECT m.item_id, m.who, m.at FROM marks m JOIN items i ON i.id=m.item_id WHERE i.d=?",
        (d,),
    ):
        marks.setdefault(r["item_id"], {})[r["who"]] = r["at"]
    items = [
        {"id": r["id"], "kind": r["kind"], "title": r["title"], "t": r["t"], "marks": marks.get(r["id"], {})}
        for r in rows
    ]
    progress = {}
    for who in WHO:
        progress[who] = {
            "done": sum(1 for i in items if who in i["marks"]),
            "total": len(items),
        }
    return {"d": d, "items": items, "progress": progress, "now": datetime.utcnow().isoformat()}


class NewItem(BaseModel):
    d: str = Field(..., max_length=10)
    kind: str = Field(..., max_length=10)
    title: str = Field(..., min_length=1, max_length=80)
    t: str | None = Field(default=None, max_length=5)


class Mark(BaseModel):
    who: str = Field(..., max_length=10)
    on: bool = True


class CopyDay(BaseModel):
    src: str = Field(..., max_length=10)
    dst: str = Field(..., max_length=10)


@app.get("/api/day")
def get_day(request: Request, d: str):
    auth(request)
    if not RE_DATE.match(d):
        raise HTTPException(400, "плохая дата")
    con = db()
    try:
        return day_payload(con, d)
    finally:
        con.close()


@app.post("/api/items")
def add_item(request: Request, body: NewItem):
    auth(request)
    if not RE_DATE.match(body.d):
        raise HTTPException(400, "плохая дата")
    if body.kind not in KINDS:
        raise HTTPException(400, "плохой тип")
    title = " ".join(body.title.split()).strip()[:80]
    if not title:
        raise HTTPException(400, "пустое название")
    t = body.t or None
    if t is not None:
        t = t.strip()
        if not t:
            t = None
        elif not RE_TIME.match(t):
            raise HTTPException(400, "плохое время")
    con = db()
    try:
        pos = con.execute("SELECT COALESCE(MAX(pos),0)+1 FROM items WHERE d=?", (body.d,)).fetchone()[0]
        cur = con.execute(
            "INSERT INTO items(d, kind, title, t, pos, created_at) VALUES(?,?,?,?,?,?)",
            (body.d, body.kind, title, t, pos, datetime.utcnow().isoformat()),
        )
        con.commit()
        return day_payload(con, body.d)
    finally:
        con.close()


@app.post("/api/items/{item_id}/mark")
def mark_item(request: Request, item_id: int, body: Mark):
    auth(request)
    if body.who not in WHO:
        raise HTTPException(400, "плохой человек")
    con = db()
    try:
        row = con.execute("SELECT d FROM items WHERE id=?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(404, "нет такого пункта")
        if body.on:
            con.execute(
                "INSERT INTO marks(item_id, who, at) VALUES(?,?,?) "
                "ON CONFLICT(item_id, who) DO UPDATE SET at=excluded.at",
                (item_id, body.who, datetime.utcnow().isoformat()),
            )
        else:
            con.execute("DELETE FROM marks WHERE item_id=? AND who=?", (item_id, body.who))
        con.commit()
        return day_payload(con, row["d"])
    finally:
        con.close()


@app.delete("/api/items/{item_id}")
def delete_item(request: Request, item_id: int):
    auth(request)
    con = db()
    try:
        row = con.execute("SELECT d FROM items WHERE id=?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(404, "нет такого пункта")
        con.execute("DELETE FROM marks WHERE item_id=?", (item_id,))
        con.execute("DELETE FROM items WHERE id=?", (item_id,))
        con.commit()
        return day_payload(con, row["d"])
    finally:
        con.close()


@app.post("/api/copy")
def copy_day(request: Request, body: CopyDay):
    """Скопировать план дня (без отметок)."""
    auth(request)
    for x in (body.src, body.dst):
        if not RE_DATE.match(x):
            raise HTTPException(400, "плохая дата")
    con = db()
    try:
        src = con.execute(
            "SELECT kind, title, t, pos FROM items WHERE d=? ORDER BY pos, id", (body.src,)
        ).fetchall()
        if not src:
            raise HTTPException(404, "в прошлом плане пусто")
        pos = con.execute("SELECT COALESCE(MAX(pos),0) FROM items WHERE d=?", (body.dst,)).fetchone()[0]
        for i, r in enumerate(src, 1):
            con.execute(
                "INSERT INTO items(d, kind, title, t, pos, created_at) VALUES(?,?,?,?,?,?)",
                (body.dst, r["kind"], r["title"], r["t"], pos + i, datetime.utcnow().isoformat()),
            )
        con.commit()
        return day_payload(con, body.dst)
    finally:
        con.close()


@app.get("/api/health")
def health():
    return JSONResponse({"ok": True})


class NoCacheStatic(StaticFiles):
    async def get_response(self, path, scope):
        resp = await super().get_response(path, scope)
        if path.endswith((".html", ".js", ".css", ".webmanifest")) or path in ("", "."):
            resp.headers["Cache-Control"] = "no-cache, must-revalidate"
        return resp


app.mount("/", NoCacheStatic(directory=STATIC, html=True), name="static")
