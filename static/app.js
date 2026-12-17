/* «Наш день» — общий календарь тренировок и еды */
(() => {
  "use strict";

  const PEOPLE = {
    tim:   { name: "Тимофей", letter: "Т", cls: "tim" },
    daria: { name: "Дарья",   letter: "Д", cls: "daria" },
  };
  const KIND_LABEL = { meal: "🍽️ Еда", workout: "🏋️ Движение" };
  const BASE = location.pathname.replace(/[^/]*$/, ""); // "/den/" — префикс приложения

  const $ = (id) => document.getElementById(id);
  const el = {
    gate: $("gate"), gateKey: $("gateKey"), gateGo: $("gateGo"),
    whoSheet: $("whoSheet"), addSheet: $("addSheet"),
    whoBtn: $("whoBtn"), whoName: $("whoName"),
    dateBig: $("dateBig"), dateSmall: $("dateSmall"),
    prev: $("prevDay"), next: $("nextDay"), dateWrap: $("dateWrap"),
    progress: $("progress"), list: $("list"), empty: $("empty"),
    copyBtn: $("copyBtn"), editBtn: $("editBtn"),
    addBtn: $("addBtn"), chips: $("chips"),
    fTitle: $("fTitle"), fTime: $("fTime"),
    cancelAdd: $("cancelAdd"), saveAdd: $("saveAdd"),
    toast: $("toast"),
  };

  const store = {
    get key() { return localStorage.getItem("den_key") || ""; },
    set key(v) { localStorage.setItem("den_key", v); },
    get who() { return localStorage.getItem("den_who") || ""; },
    set who(v) { localStorage.setItem("den_who", v); },
  };

  let state = { d: "", items: [], progress: {} };
  let prevMarks = null;
  let editMode = false;
  let addKind = "meal";
  let busy = false;

  /* ---------- утилиты ---------- */
  const pad = (n) => String(n).padStart(2, "0");
  const isoDate = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  const todayISO = () => isoDate(new Date());

  function shiftDate(iso, delta) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + delta);
    return isoDate(dt);
  }

  function prettyDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const full = dt.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
    return full.charAt(0).toUpperCase() + full.slice(1);
  }

  function relativeTitle(iso) {
    const t = todayISO();
    if (iso === t) return "Сегодня";
    if (iso === shiftDate(t, -1)) return "Вчера";
    if (iso === shiftDate(t, 1)) return "Завтра";
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const s = dt.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
    return s + (dt.getFullYear() !== new Date().getFullYear() ? ` ${dt.getFullYear()}` : "");
  }

  function toast(text, ms = 2200) {
    el.toast.textContent = text;
    el.toast.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.toast.classList.remove("show"), ms);
  }

  function buzz(ms = 12) {
    if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (_) {} }
  }

  /* ---------- сеть ---------- */
  async function api(path, opts = {}) {
    const url = new URL(path.replace(/^\/+/, ""), location.origin + BASE);
    if (!url.searchParams.has("k")) url.searchParams.set("k", store.key);
    const res = await fetch(url.toString(), {
      ...opts,
      headers: { "Content-Type": "application/json", "X-Den-Key": store.key, ...(opts.headers || {}) },
    });
    if (res.status === 401) { if (store.key) showGate(); throw new Error("нет доступа"); }
    if (!res.ok) {
      let msg = "Не получилось сохранить";
      try { const j = await res.json(); if (j.detail) msg = j.detail; } catch (_) {}
      throw new Error(msg);
    }
    return res.json();
  }

  const loadDay = (d) => api(`/api/day?d=${encodeURIComponent(d)}`);
  const postMark = (id, who, on) => api(`/api/items/${id}/mark`, { method: "POST", body: JSON.stringify({ who, on }) });
  const postItem = (body) => api("/api/items", { method: "POST", body: JSON.stringify(body) });
  const delItem = (id) => api(`/api/items/${id}`, { method: "DELETE" });
  const copyDay = (src, dst) => api("/api/copy", { method: "POST", body: JSON.stringify({ src, dst }) });

  /* ---------- отрисовка ---------- */
  function personPill(item, who) {
    const p = PEOPLE[who];
    const on = !!item.marks[who];
    const mine = store.who === who;
    return `<button class="pill ${p.cls}${on ? " on" : ""}${mine ? " mine" : ""}"
              data-act="mark" data-id="${item.id}" data-who="${who}"
              aria-label="${p.name}: ${on ? "сделано" : "не сделано"}">${p.letter}</button>`;
  }

  function renderItem(item) {
    const both = item.marks.tim && item.marks.daria;
    const time = item.t ? `<span class="time">${item.t}</span>` : "";
    const del = editMode ? `<button class="del" data-act="del" data-id="${item.id}" aria-label="Удалить">✕</button>` : "";
    return `<div class="item${both ? " both-done" : ""}" data-id="${item.id}">
      <div class="meta"><span class="title">${escapeHtml(item.title)}</span>${time}</div>
      <div class="pills">${personPill(item, "tim")}${personPill(item, "daria")}</div>
      ${del}
    </div>`;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function render() {
    el.dateBig.textContent = relativeTitle(state.d);
    el.dateSmall.textContent = prettyDate(state.d);

    const prog = state.progress || {};
    el.progress.innerHTML = ["tim", "daria"].map((who) => {
      const p = PEOPLE[who];
      const done = (prog[who] || {}).done || 0;
      const total = (prog[who] || {}).total || state.items.length;
      const pct = total ? Math.round((done / total) * 100) : 0;
      return `<div class="progress-row">
        <span class="progress-name">${p.name}</span>
        <span class="bar"><i class="${p.cls}" style="width:${pct}%"></i></span>
        <span class="progress-count">${done} из ${total}</span>
      </div>`;
    }).join("");

    const meals = state.items.filter((i) => i.kind === "meal");
    const workouts = state.items.filter((i) => i.kind === "workout");
    let html = "";
    if (meals.length) html += `<div class="section-head"><span>${KIND_LABEL.meal}</span></div>` + meals.map(renderItem).join("");
    if (workouts.length) html += `<div class="section-head"><span>${KIND_LABEL.workout}</span></div>` + workouts.map(renderItem).join("");
    el.list.innerHTML = html;

    el.empty.classList.toggle("hidden", state.items.length > 0);
    el.copyBtn.classList.toggle("hidden", state.items.length > 0);
    el.editBtn.classList.toggle("active", editMode);
    el.editBtn.textContent = editMode ? "✓" : "✏️";
    el.whoName.textContent = store.who ? PEOPLE[store.who].name : "…";
  }

  function announceChanges(next) {
    if (!prevMarks) { prevMarks = snapshot(next); return; }
    const before = prevMarks;
    for (const item of next.items) {
      for (const who of ["tim", "daria"]) {
        if (item.marks[who] && !(before[item.id] || {})[who] && who !== store.who) {
          toast(`${PEOPLE[who].name}: «${item.title}» сделано`);
        }
      }
    }
    prevMarks = snapshot(next);
  }

  const snapshot = (data) => {
    const m = {};
    data.items.forEach((i) => { m[i.id] = { ...i.marks }; });
    return m;
  };

  async function refresh(silent = false) {
    if (busy || !store.key) return;
    busy = true;
    try {
      const data = await loadDay(state.d);
      if (data.d !== state.d) return;
      state = data;
      announceChanges(data);
      render();
    } catch (e) {
      if (!silent && e.message !== "нет доступа") toast(e.message);
    } finally {
      busy = false;
    }
  }

  async function goTo(d, silent = false) {
    state = { d, items: [], progress: {} };
    el.list.innerHTML = "";
    render();
    prevMarks = null;
    busy = false;           // не пропускаем загрузку, если предыдущий запрос ещё висит
    await refresh(silent);
  }

  /* ---------- действия ---------- */
  async function toggleMark(id, who) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    const on = !item.marks[who];
    item.marks[who] = on ? new Date().toISOString() : undefined;
    if (!on) delete item.marks[who];
    render();
    buzz(on ? 18 : 8);
    try {
      const data = await postMark(id, who, on);
      if (data.d === state.d) { state = data; prevMarks = snapshot(data); render(); }
    } catch (e) {
      toast(e.message);
      refresh(true);
    }
  }

  function showGate() {
    el.gate.classList.remove("hidden");
    el.gateKey.value = "";
    el.gateKey.placeholder = "Ссылка или код";
    setTimeout(() => el.gateKey.focus(), 60);
  }

  async function openAdd() {
    if (!store.who) { el.whoSheet.classList.remove("hidden"); return; }
    addKind = "meal";
    el.chips.querySelectorAll("button").forEach((b) => b.classList.remove("on"));
    el.fTitle.value = "";
    el.fTime.value = "";
    el.addSheet.classList.remove("hidden");
    setTimeout(() => el.fTitle.focus(), 120);
  }

  async function saveNew() {
    const title = el.fTitle.value.trim();
    if (!title) { toast("Напишите название — что именно"); el.fTitle.focus(); return; }
    el.saveAdd.disabled = true;
    try {
      const data = await postItem({ d: state.d, kind: addKind, title, t: el.fTime.value || null });
      if (data.d === state.d) { state = data; prevMarks = snapshot(data); render(); }
      el.addSheet.classList.add("hidden");
      buzz(15);
      toast("Добавлено");
    } catch (e) {
      toast(e.message);
    } finally {
      el.saveAdd.disabled = false;
    }
  }

  /* ---------- события ---------- */
  el.list.addEventListener("click", (ev) => {
    const markBtn = ev.target.closest('[data-act="mark"]');
    if (markBtn) {
      toggleMark(Number(markBtn.dataset.id), markBtn.dataset.who);
      return;
    }
    const delBtn = ev.target.closest('[data-act="del"]');
    if (delBtn) {
      const item = state.items.find((i) => i.id === Number(delBtn.dataset.id));
      if (item && confirm(`Удалить «${item.title}»?`)) {
        delItem(item.id)
          .then((data) => { if (data.d === state.d) { state = data; prevMarks = snapshot(data); render(); } })
          .catch((e) => toast(e.message));
      }
    }
  });

  el.prev.addEventListener("click", () => goTo(shiftDate(state.d, -1)));
  el.next.addEventListener("click", () => goTo(shiftDate(state.d, 1)));
  el.dateWrap.addEventListener("click", () => { if (state.d !== todayISO()) goTo(todayISO()); });

  el.editBtn.addEventListener("click", () => { editMode = !editMode; render(); });

  el.whoBtn.addEventListener("click", () => el.whoSheet.classList.remove("hidden"));
  document.querySelectorAll(".who-btn").forEach((b) => {
    b.addEventListener("click", () => {
      store.who = b.dataset.who;
      el.whoSheet.classList.add("hidden");
      render();
      toast(`Привет, ${PEOPLE[store.who].name}! Теперь ваши галочки — ${PEOPLE[store.who].letter}`);
    });
  });

  el.addBtn.addEventListener("click", openAdd);
  el.cancelAdd.addEventListener("click", () => el.addSheet.classList.add("hidden"));
  el.addSheet.addEventListener("click", (e) => { if (e.target === el.addSheet) el.addSheet.classList.add("hidden"); });
  el.whoSheet.addEventListener("click", (e) => {
    if (e.target === el.whoSheet) {
      if (store.who) el.whoSheet.classList.add("hidden");
    }
  });
  el.saveAdd.addEventListener("click", saveNew);
  el.fTitle.addEventListener("keydown", (e) => { if (e.key === "Enter") saveNew(); });

  el.chips.addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-kind]");
    if (!b) return;
    el.chips.querySelectorAll("button").forEach((x) => x.classList.remove("on"));
    b.classList.add("on");
    addKind = b.dataset.kind;
    el.fTitle.value = b.dataset.title;
    el.fTime.value = b.dataset.t || "";
    el.fTitle.focus();
    el.fTitle.select();
  });

  el.copyBtn.addEventListener("click", async () => {
    try {
      const data = await copyDay(shiftDate(state.d, -1), state.d);
      state = data; prevMarks = snapshot(data); render();
      toast("План скопирован из вчера");
    } catch (e) { toast(e.message); }
  });

  el.gateGo.addEventListener("click", () => {
    const v = el.gateKey.value.trim().replace(/^.*[?&]k=/, "").replace(/[#&].*$/, "");
    if (!v) return;
    store.key = v;
    el.gate.classList.add("hidden");
    if (!store.who) el.whoSheet.classList.remove("hidden");
    goTo(state.d || todayISO());
  });
  el.gateKey.addEventListener("keydown", (e) => { if (e.key === "Enter") el.gateGo.click(); });

  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(true); });
  window.addEventListener("focus", () => refresh(true));
  setInterval(() => { if (!document.hidden && store.key) refresh(true); }, 8000);

  /* ---------- старт ---------- */
  function boot() {
    // ключ из ссылки: …/den/?k=XXXX  (потом убираем из адресной строки)
    const url = new URL(location.href);
    const k = url.searchParams.get("k");
    if (k) {
      store.key = k;
      url.searchParams.delete("k");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    state.d = todayISO();
    render();
    if (!store.key) { showGate(); return; }
    if (!store.who) el.whoSheet.classList.remove("hidden");
    refresh(true);
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  boot();
})();
