"use strict";

/* ---------- Outils ---------- */
const $ = (sel) => document.querySelector(sel);
const view = $("#view");
const DEFAULT_AVATAR = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#7c5cff"/><text x="32" y="42" font-size="30" text-anchor="middle">🤖</text></svg>');

// Crée un élément HTML : h("div", { class: "x", onclick: fn }, "texte", enfant…)
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
// Image avec image de secours si elle ne charge pas
function avatar(src, cls = "avatar") {
  const img = h("img", { class: cls, src: src || DEFAULT_AVATAR, alt: "" });
  img.addEventListener("error", () => { if (img.src !== DEFAULT_AVATAR) img.src = DEFAULT_AVATAR; }, { once: true });
  return img;
}

let toastTimer;
function toast(msg, ok = true) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast show ${ok ? "ok" : "err"}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), 3000);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Panel": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") {
    showLogin();
    throw new Error("Session expirée, reconnecte-toi");
  }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

// Exécute une action, affiche le résultat, et désactive le bouton pendant l'envoi
async function act(button, fn, okMsg = "Enregistré ✅") {
  if (button) button.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast(e.message, false);
    throw e;
  } finally {
    if (button) button.disabled = false;
  }
}

function duration(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d} j ${hr} h`;
  if (hr) return `${hr} h ${m} min`;
  return `${m} min ${s % 60} s`;
}
const fr = (n) => Number(n || 0).toLocaleString("fr-FR");
const plural = (n, word) => `${fr(n)} ${word}${n > 1 ? "s" : ""}`;
const initials = (name) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase();
function guildIcon(g) {
  if (!g.icon) return h("div", { class: "guild-icon" }, initials(g.name));
  const img = h("img", { class: "guild-icon", src: g.icon, alt: "" });
  img.addEventListener("error", () => img.replaceWith(h("div", { class: "guild-icon" }, initials(g.name))), { once: true });
  return img;
}

const sw = (input) => h("label", { class: "switch" }, input, h("span"));
function toggle(checked, onchange) {
  return sw(h("input", { type: "checkbox", checked, onchange }));
}
function channelSelect(channels, selected, emptyLabel = "— Aucun —") {
  const groups = new Map();
  for (const c of channels) {
    const key = c.category || "Sans catégorie";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  return h(
    "select",
    {},
    h("option", { value: "" }, emptyLabel),
    [...groups].map(([cat, list]) =>
      h("optgroup", { label: cat }, list.map((c) => h("option", { value: c.id, selected: c.id === selected }, `# ${c.name}`)))
    )
  );
}
const field = (label, input, help) => h("label", { class: "field" }, h("span", {}, label), input, help ? h("div", { class: "help mt8 mb0" }, help) : null);
const pageHead = (title, sub, ...right) => h("div", { class: "page-head" }, h("div", {}, h("h1", {}, title), sub ? h("p", { class: "muted" }, sub) : null), right.length ? h("div", { class: "actions" }, right) : null);
const stat = (ico, label, value) => h("div", { class: "card stat" }, h("div", { class: "ico" }, ico), h("div", {}, h("div", { class: "label" }, label), h("div", { class: "value" }, value)));
const settingRow = (ico, title, desc, control, extraClass = "") =>
  h("div", { class: `setting ${extraClass}` }, h("div", { class: "with-ico" }, ico ? h("div", { class: "ico" }, ico) : null, h("div", {}, h("div", { class: "title" }, title), desc ? h("div", { class: "desc" }, desc) : null)), control);
const empty = (ico, text) => h("div", { class: "empty" }, h("span", { class: "big" }, ico), text);
function show(...children) {
  view.replaceChildren(h("div", { class: "page" }, children));
}
function loading() {
  view.replaceChildren(h("div", { class: "grid" }, [1, 2, 3, 4].map(() => h("div", { class: "skeleton" }))));
}

/* ---------- Connexion ---------- */
function showLogin() {
  stopPolling();
  live.close();
  $("#app").classList.add("hidden");
  $("#login").classList.remove("hidden");
  $("#login-password").focus();
}
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  $("#login-error").textContent = "";
  try {
    await api("/api/login", { password: $("#login-password").value });
    $("#login-password").value = "";
    start();
  } catch (err) {
    $("#login-error").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});
$("#logout").addEventListener("click", async () => {
  await api("/api/logout", {}).catch(() => {});
  showLogin();
});

/* ---------- Barre latérale ---------- */
let lastStatus = null;
async function refreshStatus() {
  return paintStatus(await api("/api/status"));
}
function paintStatus(s) {
  lastStatus = s;
  const img = $("#bot-avatar");
  if (!img.dataset.fallback) {
    img.dataset.fallback = "1";
    img.addEventListener("error", () => { if (img.src !== DEFAULT_AVATAR) img.src = DEFAULT_AVATAR; });
  }
  const want = s.avatar || DEFAULT_AVATAR;
  if (img.getAttribute("src") !== want) img.src = want;
  $("#bot-name").textContent = s.tag || "Bot";
  const [label, cls] = botState(s);
  $("#bot-dot").className = `dot ${s.online ? "ok" : "off"}`;
  const st = $("#bot-state");
  st.textContent = s.online && !s.power ? `En ligne · ${s.ping} ms` : label;
  st.className = `pill ${cls}`;
  return s;
}
/** Texte et couleur de l'état du bot. */
function botState(s) {
  if (s.power === "starting") return ["Connexion…", "warn"];
  if (s.power === "stopping") return ["Mise hors ligne…", "warn"];
  if (s.online) return ["En ligne", "ok"];
  if (s.offline) return ["Hors ligne (en pause)", "off"];
  return ["Hors ligne", "off"];
}

/** Bouton qui met le bot en ligne ou hors ligne. */
function powerButton(s0, size = "") {
  const btn = h("button", { class: "btn" });
  const paint = (s) => {
    const goingOnline = !s.online;
    btn.className = `btn ${size} ${goingOnline ? "primary" : "danger"}`;
    btn.textContent = s.power ? "⏳ Patiente…" : goingOnline ? "▶️ Mettre en ligne" : "⏸️ Mettre hors ligne";
    btn.disabled = !!s.power;
    btn.dataset.target = goingOnline ? "on" : "off";
  };
  btn.addEventListener("click", async () => {
    const online = btn.dataset.target === "on";
    if (!online && !confirm("Mettre le bot hors ligne ?\n\nIl n'apparaîtra plus en ligne sur Discord et ne répondra plus aux commandes, jusqu'à ce que tu le remettes en ligne ici. Le site reste accessible.")) return;
    try {
      const r = await act(btn, () => api("/api/power", { online }), online ? "Connexion du bot à Discord…" : "Mise hors ligne du bot…");
      paint({ ...lastStatus, power: online ? "starting" : "stopping" });
      if (r.restarting) {
        live.close();
        await waitFor((s) => (online ? s.online : s.offline && !s.power), 5000);
        live.connect();
      } else if (online) {
        await waitFor((s) => s.online, 2000, 45);
      }
      const s = await refreshStatus().catch(() => null);
      if (s) {
        toast(s.online ? "Le bot est en ligne ✅" : "Le bot est hors ligne ⏸️", online === !!s.online);
        router();
      }
    } catch {}
  });
  paint(s0);
  return { el: btn, paint };
}
/** Attend que le statut du bot vérifie `check` (le site peut être coupé pendant un redémarrage). */
async function waitFor(check, every = 5000, tries = 36) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, every));
    try {
      const s = await refreshStatus();
      if (check(s)) return s;
    } catch {}
  }
  return null;
}

/* ---------- Pages ---------- */
let pageTimer = null;
let logsTimer = null;
let pageCleanup = [];
function stopPolling() {
  clearInterval(pageTimer);
  clearInterval(logsTimer);
  pageTimer = logsTimer = null;
  pageCleanup.forEach((fn) => fn());
  pageCleanup = [];
}

async function pageDashboard() {
  const [s0, guilds] = await Promise.all([refreshStatus(), api("/api/guilds")]);
  const stats = h("div", { class: "grid" });
  const fillStats = (s) =>
    stats.replaceChildren(
      stat("📶", "Latence", s.online ? `${s.ping} ms` : "—"),
      stat("⏱️", "Connecté depuis", s.online ? duration(s.uptime) : "—"),
      stat("🌐", "Serveurs", fr(s.guilds)),
      stat("👥", "Membres", fr(s.members)),
      stat("🧠", "Mémoire", `${s.memoryMb} Mo`),
      stat("⚙️", "Node.js", s.node)
    );
  fillStats(s0);

  const heroDot = h("span", { class: `dot ${s0.online ? "ok" : "off"}` });
  const heroPill = h("span", { class: `pill ${botState(s0)[1]}` }, botState(s0)[0]);
  const power = powerButton(s0);
  const power2 = powerButton(s0, "small");
  const heroText = (s) => (s.online ? "Tout fonctionne. Voici l'état de ton bot en direct."
    : s.power ? "Changement en cours, patiente quelques secondes…"
    : s.offline ? "Le bot est en pause : il n'est pas connecté à Discord. Clique sur « Mettre en ligne » pour le relancer."
    : "Le bot n'est pas connecté à Discord.");
  const heroSub = h("div", { class: "muted" }, heroText(s0));
  const hero = h(
    "div",
    { class: "hero" },
    h("div", { class: "avatar-wrap lg" }, avatar(s0.avatar, "avatar lg"), heroDot),
    h(
      "div",
      { class: "info" },
      h("h1", {}, s0.tag || "Ton bot"),
      heroSub,
      h("div", { class: "meta" }, heroPill, h("span", { class: "pill brand" }, plural(s0.guilds, "serveur")), h("span", { class: "pill" }, `ID ${s0.id || "?"}`))
    ),
    h(
      "div",
      { class: "actions" },
      power.el,
      s0.invite ? h("a", { class: "btn primary", href: s0.invite, target: "_blank", rel: "noopener" }, "➕ Inviter le bot") : null
    )
  );

  const top = guilds.slice(0, 6);
  show(
    hero,
    stats,
    latencyCard(),
    h(
      "div",
      { class: "grid two mt14" },
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, "🌐 Tes serveurs"), h("a", { href: "#/serveurs" }, "Tout voir →")),
        top.length
          ? h("div", { class: "guild-list" }, top.map(guildCard))
          : empty("📭", s0.online ? "Le bot n'est sur aucun serveur. Invite-le avec le bouton en haut." : "Les serveurs s'affichent quand le bot est en ligne.")
      ),
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, "⚡ Actions rapides")),
        settingRow("🔄", "Recharger les commandes slash", "Si une commande n'apparaît pas sur Discord.",
          h("button", { class: "btn small", onclick: (e) => act(e.target, () => api("/api/commands/reload", {}), "Commandes slash rechargées ✅") }, "Recharger")),
        settingRow("🎭", "Changer le statut", "Statut et activité affichés sur Discord.", h("a", { class: "btn small", href: "#/statut" }, "Ouvrir")),
        settingRow("🖥️", "Voir la console", "Ce que le bot écrit, en direct.", h("a", { class: "btn small", href: "#/console" }, "Ouvrir")),
        settingRow("⏯️", "En ligne / hors ligne", "Met le bot en pause sur Discord sans couper le site.", power2.el),
        settingRow("⏻", "Arrêter complètement", "Coupe aussi le site. Il faudra le relancer depuis ton hébergeur.", h("button", { class: "btn small danger", onclick: stopBot }, "Arrêter"))
      )
    )
  );

  const onStatus = (s) => {
    fillStats(s);
    heroDot.className = `dot ${s.online ? "ok" : "off"}`;
    heroPill.className = `pill ${botState(s)[1]}`;
    heroPill.textContent = botState(s)[0];
    heroSub.textContent = heroText(s);
    power.paint(s);
    power2.paint(s);
  };
  pageCleanup.push(live.on("status", onStatus));
  // Secours si le temps réel ne passe pas (proxy de l'hébergeur…)
  pageTimer = setInterval(async () => {
    if (live.connected) return;
    const s = await refreshStatus().catch(() => null);
    if (s) onStatus(s);
  }, 15000);
}

/* ---------- Latence (tableau de bord) ---------- */
const LAT_SERIES = [
  { key: "gateway", label: "Connexion à Discord", short: "Discord", color: "#338ced" },
  { key: "api", label: "Réponse de l'API", short: "API", color: "#e76624" },
];
function latencyCard() {
  const card = h("div", { class: "card mt14" }, h("div", { class: "skeleton small-skel" }));
  const LEVEL = { good: ["Rapide", "ok"], medium: ["Correct", "warn"], bad: ["Lent", "off"], unknown: ["Mesure en cours…", ""] };
  const msText = (v) => (v == null ? "—" : `${fr(v)} ms`);
  const WORD = { "is-good": "● rapide", "is-mid": "● correct", "is-bad": "● lent" };
  const tile = (label, value, note, state) => h("div", { class: `lat-tile ${state || ""}` },
    h("div", { class: "muted small" }, label),
    h("div", { class: "lat-value" }, value, state ? h("span", { class: "lat-word" }, WORD[state]) : null),
    note ? h("div", { class: "muted small" }, note) : null);
  const grade = (v, good, ok) => (v == null ? "" : v <= good ? "is-good" : v <= ok ? "is-mid" : "is-bad");
  const render = (d) => {
    const now = d.summary;
    const last = d.samples[d.samples.length - 1] || {};
    const measure = h("button", { class: "btn small nowrap" }, "🔄 Mesurer maintenant");
    measure.addEventListener("click", async () => {
      const r = await act(measure, () => api("/api/latence/mesurer", {}), "Latence mesurée ✅").catch(() => null);
      if (r) render(r);
    });
    const table = h("details", { class: "mt12" }, h("summary", { class: "muted small" }, "Voir les valeurs"),
      h("div", { class: "table-scroll" }, h("table", { class: "lat-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Heure"), h("th", {}, "Discord"), h("th", {}, "API"), h("th", {}, "Réception"), h("th", {}, "Processeur"))),
        h("tbody", {}, d.samples.slice(-15).reverse().map((x) => h("tr", {},
          h("td", {}, new Date(x.t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })),
          h("td", {}, msText(x.gateway)), h("td", {}, msText(x.api)), h("td", {}, msText(x.arrivee)), h("td", {}, `${x.cpu ?? "—"} % · retard ${msText(x.lag)}`)))))));
    card.replaceChildren(
      h("div", { class: "card-head" },
        h("h2", {}, "⚡ Latence"),
        h("div", { class: "actions" }, h("span", { class: `pill ${LEVEL[now.level][1]}` }, LEVEL[now.level][0]), measure)),
      h("p", { class: "muted" }, "Mesurée toutes les minutes. Les valeurs sont les médianes de la dernière heure. Sur Discord : /ping."),
      h("div", { class: "lat-tiles" },
        tile("📡 Connexion à Discord", msText(now.gateway), last.gateway != null ? `maintenant ${msText(last.gateway)}` : null, grade(now.gateway, 80, 150)),
        tile("🌐 Réponse de l'API", msText(now.api), last.api != null ? `maintenant ${msText(last.api)}` : null, grade(now.api, 100, 200)),
        tile("📨 Réception des commandes", msText(now.arrivee), now.arrivee == null ? "aucune commande cette heure" : null, grade(now.arrivee, 400, 1000)),
        tile("⚙️ Processeur", now.cpu == null ? "—" : `${now.cpu} %`, `retard ${msText(now.lag)} · ${d.limits.cpu < 1 ? `${String(d.limits.cpu).replace(".", ",")} processeur autorisé` : `${d.limits.cpu} cœur(s)`}`, grade(now.lag, 30, 80))),
      d.samples.filter((x) => x.gateway != null || x.api != null).length >= 2
        ? h("div", { class: "mt12" }, h("div", { class: "legend" }, LAT_SERIES.map((x) => legendItem(x.label, x.color))), lineChart(d.samples, LAT_SERIES))
        : h("p", { class: "muted small" }, "Le graphique apparaît après quelques minutes de mesures."),
      now.tips.length
        ? h("div", { class: "lat-tips mt12" }, h("h3", { class: "mt0" }, "💡 Pour que le bot réponde plus vite"), now.tips.map((t) => h("p", { class: "small" }, t.text)))
        : now.level === "good" ? h("p", { class: "small ok-text mt12" }, "✅ Rien à améliorer : le bot répond vite.") : null,
      table);
  };
  const load = () => api("/api/latence").then(render).catch(() => card.remove());
  load();
  const timer = setInterval(() => (card.isConnected ? load() : clearInterval(timer)), 60e3);
  pageCleanup.push(() => clearInterval(timer));
  return card;
}

/** Courbes dans le temps (même unité pour toutes les séries). Survol = repère + info-bulle. */
function lineChart(samples, defs) {
  const narrow = window.innerWidth < 600;
  const W = narrow ? 380 : 720, H = narrow ? 200 : 180, padL = 40, padR = narrow ? 78 : 92, padT = 10, padB = 24;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const t0 = samples[0].t, t1 = samples[samples.length - 1].t || t0 + 1;
  const max = niceMax(Math.max(1, ...samples.flatMap((x) => defs.map((d) => x[d.key] || 0))));
  const x = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
  const y = (v) => padT + innerH - (v / max) * innerH;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": `Latence sur les ${Math.round((t1 - t0) / 60e3)} dernières minutes` });
  for (const f of [0, 0.5, 1]) {
    const v = Math.round(max * f);
    svg.append(s("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: f === 0 ? "axis" : "gridline" }), s("text", { x: padL - 6, y: y(v) + 4, class: "tick", "text-anchor": "end" }, `${fr(v)} ms`));
  }
  const hhmm = (t) => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const nTicks = narrow ? 2 : 4;
  let prevLabel = null;
  for (let i = 0; i <= nTicks; i++) {
    const t = t0 + ((t1 - t0) * i) / nTicks;
    if (hhmm(t) === prevLabel) continue; // pas deux fois la même heure
    prevLabel = hhmm(t);
    svg.append(s("text", { x: x(t), y: H - 6, class: "tick", "text-anchor": i === 0 ? "start" : i === nTicks ? "end" : "middle" }, prevLabel));
  }
  // Une courbe par série (coupée là où une mesure manque)
  const ends = [];
  for (const d of defs) {
    let path = "", pen = false, lastPt = null;
    for (const p of samples) {
      const v = p[d.key];
      if (v == null) { pen = false; continue; }
      path += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
      lastPt = { t: p.t, v };
    }
    svg.append(s("path", { d: path, class: "line", stroke: d.color }));
    if (lastPt) ends.push({ d, ...lastPt, ly: y(lastPt.v) });
  }
  // Étiquettes au bout des courbes, écartées si elles se chevauchent
  ends.sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < ends.length; i++) if (ends[i].ly - ends[i - 1].ly < 14) ends[i].ly = ends[i - 1].ly + 14;
  for (const e of ends) {
    svg.append(s("circle", { cx: x(e.t), cy: y(e.v), r: 4, fill: e.d.color, class: "end-dot" }));
    svg.append(s("text", { x: x(e.t) + 10, y: e.ly + 4, class: "end-label" }, `${e.d.short} ${fr(e.v)} ms`));
  }
  // Survol : repère vertical + points + info-bulle sur la mesure la plus proche
  const wrap = h("div", { class: "chart-wrap" });
  const tip = h("div", { class: "chart-tip hidden" });
  const cross = s("line", { class: "crosshair", y1: padT, y2: padT + innerH, visibility: "hidden" });
  const dots = defs.map((d) => s("circle", { r: 4, fill: d.color, class: "hover-dot", visibility: "hidden" }));
  svg.append(cross, ...dots);
  const hit = s("rect", { x: padL, y: padT, width: innerW, height: innerH, fill: "transparent" });
  hit.addEventListener("mousemove", (ev) => {
    const r = svg.getBoundingClientRect();
    const mx = ((ev.clientX - r.left) / r.width) * W;
    const t = t0 + ((mx - padL) / innerW) * (t1 - t0);
    let best = samples[0];
    for (const p of samples) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    const bx = x(best.t);
    cross.setAttribute("x1", bx); cross.setAttribute("x2", bx); cross.setAttribute("visibility", "visible");
    defs.forEach((d, i) => {
      const v = best[d.key];
      dots[i].setAttribute("visibility", v == null ? "hidden" : "visible");
      if (v != null) { dots[i].setAttribute("cx", bx); dots[i].setAttribute("cy", y(v)); }
    });
    tip.replaceChildren(h("div", { class: "bold" }, hhmm(best.t)), ...defs.map((d) => h("div", {}, legendItem(`${d.label} : ${best[d.key] == null ? "—" : `${fr(best[d.key])} ms`}`, d.color))));
    tip.classList.remove("hidden");
    const pct = bx / W;
    tip.style.left = `${pct * 100}%`;
    tip.classList.toggle("left", pct > 0.6);
    tip.classList.toggle("right", pct < 0.3);
  });
  hit.addEventListener("mouseleave", () => {
    tip.classList.add("hidden");
    cross.setAttribute("visibility", "hidden");
    dots.forEach((dt) => dt.setAttribute("visibility", "hidden"));
  });
  svg.append(hit);
  wrap.append(svg, tip);
  return wrap;
}

const guildCard = (g) =>
  h("a", { class: "guild-item", href: `#/serveurs/${g.id}` }, guildIcon(g), h("div", {}, h("div", { class: "name" }, g.name), h("div", { class: "muted" }, plural(g.members, "membre"))), h("span", { class: "arrow" }, "→"));

async function stopBot(e) {
  if (!confirm("Arrêter le bot ? Il faudra le relancer depuis ton hébergeur.")) return;
  await act(e.target, () => api("/api/stop", {}), "Arrêt en cours…");
}

async function pageGuilds() {
  const guilds = await api("/api/guilds");
  const list = h("div", { class: "guild-list" });
  const search = h("input", { type: "search", placeholder: "Rechercher un serveur…" });
  const render = () => {
    const q = search.value.trim().toLowerCase();
    const shown = guilds.filter((g) => g.name.toLowerCase().includes(q));
    list.replaceChildren(...(shown.length ? shown.map(guildCard) : [empty("🔍", "Aucun serveur ne correspond.")]));
  };
  search.addEventListener("input", render);
  render();
  show(
    pageHead("Serveurs", `Le bot est sur ${plural(guilds.length, "serveur")}. Clique sur un serveur pour le configurer.`),
    guilds.length > 0 ? h("div", { class: "search mb0" }, search) : null,
    guilds.length ? h("div", { class: "mt14" }, list) : h("div", { class: "card" }, empty("📭", "Le bot n'est sur aucun serveur pour l'instant. Utilise « Inviter le bot » sur le tableau de bord."))
  );
}

const GUILD_TABS = [
  ["infos", "📋 Infos"],
  ["membres", "👥 Membres"],
  ["moderation", "🔨 Modération"],
  ["commandes", "⌨️ Commandes"],
  ["protections", "🛡️ Protections"],
  ["logs", "📜 Logs"],
  ["bienvenue", "👋 Arrivées / départs"],
  ["niveaux", "📈 Niveaux & économie"],
  ["classements", "🏆 Classements"],
  ["communaute", "🎉 Giveaways & tickets"],
  ["reglement", "📜 Règlement & hiérarchie"],
  ["message", "✉️ Envoyer un message"],
];

async function pageGuild(id, tab = "infos", extra = null) {
  const g = await api(`/api/guilds/${id}`);
  const reload = (t = tab) => pageGuild(id, t, extra);
  const active = Object.values(g.protections).filter(Boolean).length;
  const body = h("div");
  const tabs = h(
    "div",
    { class: "tabs" },
    GUILD_TABS.map(([key, label]) => h("button", { class: key === tab ? "active" : "", onclick: () => (location.hash = `#/serveurs/${id}/${key}`) }, label))
  );
  const renderers = { membres: tabMembers, moderation: tabModeration, communaute: tabCommunity, classements: tabBoards, reglement: tabDocs, commandes: tabCommands, infos: tabInfos, protections: tabProtections, logs: tabLogs, bienvenue: tabWelcome, niveaux: tabLevels, message: tabMessage };
  body.append(...[].concat((renderers[tab] || tabInfos)(g, reload, extra)));
  show(
    h("a", { class: "back", href: "#/serveurs" }, "← Tous les serveurs"),
    h(
      "div",
      { class: "guild-head" },
      guildIcon(g),
      h(
        "div",
        {},
        h("h1", { class: "m0" }, g.name),
        h(
          "div",
          { class: "meta" },
          h("span", { class: "pill" }, `👥 ${plural(g.members, "membre")}`),
          h("span", { class: `pill ${active ? "ok" : "off"}` }, `🛡️ ${active}/5 protections`),
          g.welcome.arrivee.enabled ? h("span", { class: "pill brand" }, "👋 Bienvenue active") : null,
          g.levels.enabled ? h("span", { class: "pill brand" }, "📈 Niveaux actifs") : null
        )
      )
    ),
    tabs,
    body
  );
}

function tabInfos(g) {
  return [
    statsCharts(g),
    h(
      "div",
      { class: "grid" },
      stat("👥", "Membres", fr(g.members)),
      stat("#️⃣", "Salons", fr(g.channelsCount)),
      stat("🎖️", "Rôles", fr(g.rolesCount)),
      stat("💎", "Boosts", fr(g.boosts)),
      stat("📅", "Créé le", new Date(g.createdAt).toLocaleDateString("fr-FR"))
    ),
    h(
      "div",
      { class: "card mt14" },
      settingRow(null, "Propriétaire", null, h("div", { class: "row center" }, avatar(g.owner.avatar, "avatar sm"), h("strong", {}, g.owner.name))),
      settingRow(null, "ID du serveur", null, h("code", {}, g.id))
    ),
    h(
      "div",
      { class: "card" },
      settingRow("⚠️", "Quitter ce serveur", "Le bot quittera le serveur. Il faudra le réinviter pour revenir.",
        h(
          "button",
          {
            class: "btn danger",
            onclick: async (e) => {
              if (!confirm(`Faire quitter « ${g.name} » au bot ?`)) return;
              await act(e.target, () => api(`/api/guilds/${g.id}/leave`, {}), "Le bot a quitté le serveur");
              location.hash = "#/serveurs";
            },
          },
          "Quitter"
        ))
    ),
    h("div", { class: "mt14" }, invitesCard(g)),
    h("div", { class: "mt14" }, absencesCard(g)),
    h("div", { class: "mt14" }, emojisCard(g)),
  ];
}

const PROTECTION_INFO = {
  antiraid: ["🚨", "Anti-raid", "Bloque les arrivées massives de comptes (raids)."],
  antinuke: ["💣", "Anti-nuke", "Annule les suppressions massives de salons/rôles et sanctionne l'auteur."],
  antilink: ["🔗", "Anti-lien", "Supprime les liens envoyés par les membres sans permission."],
  antispam: ["📨", "Anti-spam", "Sanctionne les membres qui envoient trop de messages trop vite."],
  antiinsulte: ["🤬", "Anti-insulte", "Supprime les messages contenant des insultes."],
};

function tabProtections(g, reload) {
  const setProt = (key) => (e) => {
    const value = e.target.checked;
    act(null, () => api(`/api/guilds/${g.id}/protections`, { key, value }), `${PROTECTION_INFO[key][1]} ${value ? "activé ✅" : "désactivé"}`).catch(() => (e.target.checked = !value));
  };
  const wlInput = h("input", { placeholder: "ID Discord du membre (ex : 123456789012345678)" });
  const wordInput = h("input", { placeholder: "Mot à bloquer" });
  const addForm = (input, onAdd) =>
    h("form", { class: "row", onsubmit: async (e) => { e.preventDefault(); await onAdd(e.submitter); reload(); } }, h("div", { class: "grow" }, input), h("button", { class: "btn primary", type: "submit" }, "Ajouter"));
  return [
    h(
      "div",
      { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "🛡️ Protections"), h("span", { class: "muted" }, "Les changements sont appliqués tout de suite.")),
      Object.entries(PROTECTION_INFO).map(([key, [ico, name, desc]]) => settingRow(ico, name, desc, toggle(g.protections[key], setProt(key))))
    ),
    h(
      "div",
      { class: "grid two mt14" },
      h(
        "div",
        { class: "card" },
        h("h2", {}, "🤍 Liste blanche"),
        h("p", { class: "muted" }, "Ces membres ne sont pas touchés par les protections. Le propriétaire n'y est jamais soumis."),
        addForm(wlInput, (btn) => act(btn, () => api(`/api/guilds/${g.id}/whitelist`, { action: "add", userId: wlInput.value }), "Membre ajouté ✅")),
        h(
          "div",
          { class: "chips" },
          g.whitelist.length ? g.whitelist.map((u) =>
            h("span", { class: "chip" }, avatar(u.avatar, "avatar tiny"), u.name,
              h("button", { title: "Retirer", onclick: async () => { await act(null, () => api(`/api/guilds/${g.id}/whitelist`, { action: "remove", userId: u.id }), "Retiré"); reload(); } }, "×"))
          ) : h("span", { class: "muted" }, "Personne pour l'instant.")
        )
      ),
      h(
        "div",
        { class: "card" },
        h("h2", {}, "🚫 Mots interdits en plus"),
        h("p", { class: "muted" }, "L'anti-insulte a déjà sa propre liste. Ajoute ici les mots en plus à bloquer sur ce serveur."),
        addForm(wordInput, (btn) => act(btn, () => api(`/api/guilds/${g.id}/insults`, { action: "add", word: wordInput.value }), "Mot ajouté ✅")),
        h(
          "div",
          { class: "chips" },
          g.insultWords.length ? g.insultWords.map((w) =>
            h("span", { class: "chip" }, w, h("button", { title: "Retirer", onclick: async () => { await act(null, () => api(`/api/guilds/${g.id}/insults`, { action: "remove", word: w }), "Retiré"); reload(); } }, "×"))
          ) : h("span", { class: "muted" }, "Aucun mot ajouté.")
        )
      )
    ),
  ];
}

function tabLogs(g) {
  return h(
    "div",
    { class: "card" },
    h("div", { class: "card-head" }, h("h2", {}, "📜 Salons de logs"), h("span", { class: "muted" }, "« Général » reçoit tout.")),
    g.logTypes.map((t) => {
      const sel = channelSelect(g.channels, g.logChannels[t.id], "— Désactivé —");
      sel.addEventListener("change", () => act(null, () => api(`/api/guilds/${g.id}/logs`, { type: t.id, channelId: sel.value || null })));
      return settingRow(t.emoji, t.label, t.desc, h("div", { class: "select-w" }, sel), "stack");
    })
  );
}

function tabWelcome(g, reload) {
  const card = (type, title, desc) => {
    const c = g.welcome[type];
    const enabled = h("input", { type: "checkbox", checked: c.enabled });
    const image = h("input", { type: "checkbox", checked: c.image });
    const channel = channelSelect(g.channels, c.channelId, "— Choisir un salon —");
    const message = h("textarea", { value: c.message, maxlength: 1500 });
    const t = h("input", { value: c.title, maxlength: 40 });
    const sub = h("input", { value: c.subtitle, maxlength: 80 });
    const col = h("input", { type: "color", value: c.color });
    return h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          await act(e.submitter, () =>
            api(`/api/guilds/${g.id}/welcome`, {
              type,
              patch: { enabled: enabled.checked, image: image.checked, channelId: channel.value || null, message: message.value, title: t.value, subtitle: sub.value, color: col.value },
            })
          );
          reload();
        },
      },
      settingRow(null, title, desc, sw(enabled), "pt0"),
      field("Salon", channel),
      field("Message", message, "Variables : {membre} (mention), {pseudo}, {nom}, {serveur}, {compte} (nombre de membres)"),
      settingRow("🖼️", "Image", "Une carte avec l'avatar du membre.", sw(image)),
      h("div", { class: "row" }, h("div", { class: "grow" }, field("Titre de l'image", t)), h("div", { class: "grow" }, field("Sous-titre", sub)), field("Couleur", col)),
      h("button", { class: "btn primary", type: "submit" }, "💾 Enregistrer")
    );
  };
  return [h("div", { class: "grid two" }, card("arrivee", "👋 Arrivées", "Message quand quelqu'un rejoint."), card("depart", "🚪 Départs", "Message quand quelqu'un part.")), h("div", { class: "mt14" }, autoroleCard(g))];
}

/* Rôles donnés automatiquement à chaque arrivée (/autorole) */
/** Carte « Emojis du serveur » : tout supprimer (copie gardée) ou remettre. */
/** Carte « Absences du staff » : salon, rôle, photo du thème, absences à venir, aperçu du tableau. */
function absencesCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
  const fd = (s) => s.split("-").reverse().slice(0, 2).join("/");
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/absences`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const preview = h("div", { class: "abs-preview muted small" }, "Aperçu en cours…");
  const loadPreview = () => api(`/api/guilds/${g.id}/absences/apercu`).then((r) => preview.replaceChildren(h("img", { src: r.image, alt: "Tableau des absences" }))).catch((e) => preview.replaceChildren(e.message));
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, d.channelId, "— Salon du tableau —");
    const role = h("select", {}, h("option", { value: "" }, "Ceux qui peuvent gérer les messages"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id, selected: r.id === d.roleId }, `@${r.name}`)));
    const themePicker = memberPicker(g);
    const saveBtn = h("button", { class: "btn primary" }, "💾 Enregistrer et publier");
    saveBtn.addEventListener("click", () => {
      if (!channel.value) return toast("Choisis un salon", false);
      send(saveBtn, { channelId: channel.value, roleId: role.value, ...(themePicker.get() ? { themeUserId: themePicker.get() } : {}) }, "Tableau publié").then(loadPreview);
    });
    const who = memberPicker(g);
    const from = h("input", { placeholder: "lundi, demain, 24/12…" });
    const to = h("input", { placeholder: "(facultatif) mercredi, 26/12…" });
    const reason = h("input", { placeholder: "(facultatif) raison", maxlength: 120 });
    const addBtn = h("button", { class: "btn" }, "➕ Ajouter l'absence");
    addBtn.addEventListener("click", () => {
      if (!who.get()) return toast("Choisis le membre du staff", false);
      if (!from.value.trim()) return toast("Indique le premier jour", false);
      send(addBtn, { action: "ajouter", userId: who.get(), from: from.value, to: to.value, reason: reason.value }, "Absence ajoutée").then(loadPreview);
    });
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🗓️ Absences du staff"),
        h("span", { class: `pill ${d.channelId ? "ok" : ""}` }, d.channelId ? "Tableau actif" : "Pas encore réglé")),
      h("p", { class: "muted" }, "Un tableau de la semaine (lundi → dimanche) dans le salon choisi, aux couleurs d'une photo de profil. Le staff signale ses absences avec /absence ajouter ; sans absence, il est compté présent. Le tableau se met à jour à chaque absence et chaque jour."),
      h("div", { class: "grid two" }, field("Salon du tableau", channel), field("Rôle du staff", role)),
      field("Photo de profil pour les couleurs", themePicker.el, d.themeUserId ? "Une photo est déjà choisie ; laisse vide pour la garder." : "Par défaut : celle du propriétaire du serveur."),
      h("div", { class: "mt8" }, saveBtn),
      h("h3", { class: "mt14" }, "Ajouter une absence"),
      h("div", { class: "grid two" }, field("Membre du staff", who.el), field("Raison", reason)),
      h("div", { class: "grid two" }, field("Premier jour", from), field("Dernier jour", to)),
      h("div", { class: "mt8" }, addBtn),
      h("h3", { class: "mt14" }, `Absences prévues (${d.absences.length})`),
      d.absences.length ? h("div", { class: "rows" }, d.absences.map((a) => h("div", { class: "row-item" },
        avatar(a.user?.avatar, "avatar sm"),
        h("div", { class: "grow" }, h("div", { class: "bold" }, a.user?.name ?? a.userId),
          h("div", { class: "muted small" }, `${a.from === a.to ? `${DAYS[(new Date(`${a.from}T12:00:00Z`).getUTCDay() + 6) % 7]} ${fd(a.from)}` : `du ${fd(a.from)} au ${fd(a.to)}`}${a.reason ? ` · ${a.reason}` : ""}`)),
        h("button", { class: "btn small ghost", onclick: (e) => confirm("Retirer cette absence ?") && send(e.currentTarget, { action: "retirer", id: a.id }, "Absence retirée").then(loadPreview) }, "Retirer")))) : h("p", { class: "muted" }, "Aucune absence prévue : tout le staff est présent ✅"),
      h("div", { class: "card-head mt14" }, h("h3", { class: "m0" }, "Aperçu du tableau"), h("button", { class: "btn small ghost", onclick: () => { preview.replaceChildren("Aperçu en cours…"); loadPreview(); } }, "🔄 Actualiser")),
      preview,
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/absences`).then((d) => { render(d); if (d.available) loadPreview(); }).catch(() => card.remove());
  return card;
}

/** Carte « Invitations » : classement, remise à zéro et invitations bonus (membre ou rôle). */
function invitesCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const render = (d) => {
    if (!d.available) return card.remove();
    const picker = memberPicker(g);
    const role = h("select", {}, h("option", { value: "" }, "— ou tous les membres d'un rôle —"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id }, `@${r.name}`)));
    const amount = h("input", { type: "number", value: "5", step: "1" });
    const target = () => {
      const userId = picker.get();
      if (userId && role.value) return toast("Choisis un membre OU un rôle, pas les deux", false), null;
      if (!userId && !role.value) return toast("Choisis un membre ou un rôle", false), null;
      return { userId, roleId: role.value || null, who: userId ? "ce membre" : `tous les membres de @${g.roles.find((r) => r.id === role.value)?.name}` };
    };
    const send = async (btn, body, msg) => {
      const r = await act(btn, () => api(`/api/guilds/${g.id}/invitations`, body), msg).catch(() => null);
      if (r) render(r);
    };
    const addBtn = h("button", { class: "btn primary" }, "🎁 Ajouter");
    addBtn.addEventListener("click", () => {
      const t = target();
      const n = Number(amount.value);
      if (!t) return;
      if (!Number.isInteger(n) || !n) return toast("Nombre invalide", false);
      send(addBtn, { action: "add", userId: t.userId, roleId: t.roleId, amount: n }, n > 0 ? `+${n} invitation(s)` : `${n} invitation(s)`);
    });
    const resetBtn = h("button", { class: "btn danger" }, "♻️ Remettre à 0");
    resetBtn.addEventListener("click", () => {
      const t = target();
      if (t && confirm(`Remettre à 0 les invitations de ${t.who} ?`)) send(resetBtn, { action: "reset", userId: t.userId, roleId: t.roleId }, "Invitations remises à 0");
    });
    const medals = ["🥇", "🥈", "🥉"];
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "📨 Invitations")),
      h("p", { class: "muted" }, "Classement des invitations valides (arrivées − départs − comptes récents + bonus). Sur Discord : /invite, /addinvite et /resetinvit (admins)."),
      h("div", { class: "grid two" }, field("Membre", picker.el), field("Rôle", role)),
      h("div", { class: "grid two mt8" }, field("Nombre d'invitations", amount, "Négatif pour en retirer."), h("div", { class: "inv-actions" }, addBtn, resetBtn)),
      d.top.length ? h("div", { class: "rows mt14" }, d.top.map((x, i) => h("div", { class: "row-item" },
        h("div", { class: "num" }, medals[i] ?? String(i + 1)), avatar(x.user.avatar, "avatar sm"),
        h("div", { class: "grow" }, h("div", { class: "bold" }, x.user.name),
          h("div", { class: "muted small" }, `${plural(x.valid, "invitation")}${x.bonus ? ` (dont ${x.bonus > 0 ? "+" : ""}${x.bonus} bonus)` : ""} · ${x.left} partis · ${x.fake} récents`))))) : h("p", { class: "muted mt14" }, "Aucune invitation enregistrée pour l'instant."),
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/invitations`).then(render).catch(() => card.remove());
  return card;
}

function emojisCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/emojis`).then(render).catch(() => card.remove());
  const run = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/emojis`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    const type = h("select", {}, [["tous", "Tous"], ["statiques", "Non animés"], ["animes", "Animés"]].map(([v, l]) => h("option", { value: v }, l)));
    const del = h("button", { class: "btn danger", disabled: !d.count || !d.canManage }, `🗑️ Supprimer les emojis`);
    del.addEventListener("click", () => {
      const n = type.value === "tous" ? d.count : type.value === "animes" ? d.animated : d.count - d.animated;
      if (!n) return toast("Aucun emoji de ce type", false);
      if (!confirm(`Supprimer ${n} emoji(s) du serveur ?\nLes messages déjà envoyés ne sont pas touchés, et une copie est gardée pour les remettre.`)) return;
      run(del, { action: "supprimer", type: type.value }, "Emojis supprimés");
    });
    const restore = d.saved ? h("button", { class: "btn", disabled: !d.canManage }, `↩️ Remettre les ${d.saved.count} emojis supprimés`) : null;
    restore?.addEventListener("click", () => run(restore, { action: "restaurer" }, "Emojis remis"));
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, `😀 Emojis du serveur (${d.count})`)),
      h("p", { class: "muted" }, "Supprime les emojis de Paramètres du serveur → Émoji. Les messages déjà envoyés ne sont pas touchés. Le bot garde une copie pour pouvoir les remettre. Sur Discord : /emojis supprimer, /emojis restaurer."),
      !d.canManage ? h("p", { class: "warn-text" }, "⚠️ Le bot n'a pas la permission « Gérer les expressions ».") : null,
      d.emojis.length ? h("div", { class: "emoji-grid" }, d.emojis.map((e) => h("img", { src: e.url, alt: e.name, title: `:${e.name}:`, loading: "lazy" }))) : h("p", { class: "muted" }, "Aucun emoji sur le serveur."),
      h("div", { class: "row-inline mt12" }, type, del, restore),
      d.saved ? h("p", { class: "muted small mt8" }, `Copie du ${fmtDate(d.saved.at, true)} : ${plural(d.saved.count, "emoji")}.`) : null,
    ].filter(Boolean));
  };
  load();
  return card;
}

function autoroleCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const send = async (body, okMsg, btn) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/autorole`, body), okMsg).catch(() => null);
    if (r) render(r);
  };
  const render = (a) => {
    if (!a.available) return card.remove();
    const column = (kind, title, list) => {
      const sel = h("select", {}, h("option", { value: "" }, "— Ajouter un rôle —"),
        g.roles.filter((r) => !r.managed && !list.some((x) => x.id === r.id)).map((r) => h("option", { value: r.id }, `@${r.name}`)));
      sel.addEventListener("change", () => sel.value && send({ add: sel.value, kind }, "Rôle ajouté ✅", null));
      return h("div", {},
        h("h3", { class: "mt0" }, title),
        list.length
          ? h("div", { class: "chips" }, list.map((r) => h("span", { class: `chip ${r.problem ? "warn" : ""}`, title: r.problem || "" },
              `@${r.name ?? r.id}`, r.problem ? ` ⚠️` : null,
              h("button", { title: "Retirer", onclick: (e) => send({ remove: r.id }, "Rôle retiré", e.currentTarget) }, "×"))))
          : h("p", { class: "muted small" }, "Aucun rôle."),
        h("div", { class: "mt8" }, sel),
        list.filter((r) => r.problem).map((r) => h("p", { class: "small warn-text" }, `⚠️ @${r.name ?? r.id} : ${r.problem}`)));
    };
    card.replaceChildren(
      h("div", { class: "card-head" }, h("h2", {}, "🎭 Rôles automatiques"),
        h("label", { class: "inline-toggle" }, h("span", { class: "muted small" }, "Activés"),
          toggle(a.enabled, (e) => send({ enabled: e.target.checked }, e.target.checked ? "Rôles automatiques activés ✅" : "Rôles automatiques désactivés", null)))),
      h("p", { class: "muted" }, "Ces rôles sont donnés à chaque arrivée. Si le serveur demande d'accepter le règlement, ils sont donnés une fois le règlement accepté. Sur Discord : /autorole."),
      h("div", { class: "grid two" }, column("humans", "👤 Membres", a.humans), column("bots", "🤖 Bots", a.bots)));
  };
  api(`/api/guilds/${g.id}/autorole`).then(render).catch(() => card.remove());
  return card;
}

function tabLevels(g, reload) {
  return [levelSettings(g, reload), progressionCards(g)];
}
function levelSettings(g, reload) {
  const L = g.levels;
  const enabled = h("input", { type: "checkbox", checked: L.enabled });
  const channel = channelSelect(g.channels, L.channelId, "— Salon où le membre a écrit —");
  const message = h("textarea", { value: L.message, maxlength: 500 });
  const col = h("input", { type: "color", value: L.color });
  const E = g.economy;
  const name = h("input", { value: E.name, maxlength: 30 });
  const emoji = h("input", { value: E.emoji, maxlength: 60 });
  const rob = h("input", { type: "checkbox", checked: E.robEnabled });
  return h(
    "div",
    { class: "grid two" },
    h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          await act(e.submitter, () => api(`/api/guilds/${g.id}/levels`, { patch: { enabled: enabled.checked, channelId: channel.value || null, message: message.value, color: col.value } }));
          reload();
        },
      },
      settingRow(null, "📈 Niveaux", "Les membres gagnent de l'XP en écrivant et en vocal.", sw(enabled), "pt0"),
      field("Salon des annonces de niveau", channel),
      field("Message de passage de niveau", message, "Variables : {membre}, {niveau}"),
      field("Couleur de la carte de rang", col),
      h("button", { class: "btn primary", type: "submit" }, "💾 Enregistrer")
    ),
    h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          await act(e.submitter, () => api(`/api/guilds/${g.id}/economy`, { patch: { name: name.value, emoji: emoji.value, robEnabled: rob.checked } }));
          reload();
        },
      },
      h("h2", {}, "💰 Économie"),
      h("div", { class: "row" }, h("div", { class: "grow" }, field("Nom de la monnaie", name)), h("div", { class: "grow" }, field("Emoji", emoji))),
      settingRow("🦹", "Autoriser /voler", "Les membres peuvent se voler de l'argent.", sw(rob)),
      h("button", { class: "btn primary", type: "submit" }, "💾 Enregistrer")
    )
  );
}

function tabMessage(g) {
  const channel = channelSelect(g.channels, null, "— Choisir un salon —");
  const asEmbed = h("input", { type: "checkbox" });
  const title = h("input", { maxlength: 256, placeholder: "Titre (facultatif)" });
  const col = h("input", { type: "color", value: "#7c5cff" });
  const content = h("textarea", { maxlength: 2000, placeholder: "Ton message…", class: "tall" });
  const mentions = h("input", { type: "checkbox" });
  const counter = h("span", { class: "count" }, "0 / 2000");
  const embedFields = h("div", { class: "row hidden" }, h("div", { class: "grow" }, field("Titre de l'embed", title)), field("Couleur", col));

  // Aperçu façon Discord, mis à jour en direct
  const s = lastStatus || {};
  const pText = h("div", { class: "text" });
  const pEmbedTitle = h("div", { class: "etitle" });
  const pEmbedText = h("div", { class: "text" });
  const pEmbed = h("div", { class: "dembed hidden" }, h("div", { class: "dembed-main" }, pEmbedTitle, pEmbedText));
  const pChannel = h("div", { class: "preview-label" });
  const preview = h(
    "div",
    {},
    pChannel,
    h(
      "div",
      { class: "preview" },
      h("div", { class: "dmsg" }, avatar(s.avatar), h("div", {}, h("div", {}, h("span", { class: "author" }, (s.tag || "Bot").split("#")[0]), h("span", { class: "tag" }, "APP"), h("span", { class: "time" }, "Aujourd'hui")), pText, pEmbed))
    )
  );
  const update = () => {
    const txt = content.value;
    counter.textContent = `${txt.length} / 2000`;
    const opt = channel.selectedOptions[0];
    pChannel.textContent = `Aperçu ${channel.value ? "dans " + opt.textContent : ""}`;
    const placeholder = (el, val, ph) => {
      el.textContent = val || ph;
      el.classList.toggle("placeholder", !val);
    };
    if (asEmbed.checked) {
      pText.classList.add("hidden");
      pEmbed.classList.remove("hidden");
      pEmbed.style.borderLeftColor = col.value;
      pEmbedTitle.textContent = title.value;
      pEmbedTitle.classList.toggle("hidden", !title.value);
      placeholder(pEmbedText, txt, "Ton message apparaîtra ici…");
    } else {
      pText.classList.remove("hidden");
      pEmbed.classList.add("hidden");
      placeholder(pText, txt, "Ton message apparaîtra ici…");
    }
  };
  for (const el of [content, title, col, channel, asEmbed]) el.addEventListener("input", update);
  asEmbed.addEventListener("change", () => { embedFields.classList.toggle("hidden", !asEmbed.checked); update(); });
  update();

  return h(
    "div",
    { class: "grid two" },
    h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          const r = await act(e.submitter, () =>
            api(`/api/guilds/${g.id}/send`, {
              channelId: channel.value,
              content: content.value,
              asEmbed: asEmbed.checked,
              title: title.value,
              color: col.value,
              allowMentions: mentions.checked,
            }), "Message envoyé ✅");
          content.value = "";
          title.value = "";
          update();
          return r;
        },
      },
      h("h2", {}, "✉️ Faire parler le bot"),
      field("Salon", channel),
      settingRow(null, "Envoyer en embed", "Un encadré coloré avec un titre.", sw(asEmbed), "pt0"),
      embedFields,
      h("label", { class: "field" }, h("div", { class: "field-head" }, "Message", counter), content),
      settingRow(null, "Autoriser les mentions", "Sinon @everyone et les mentions ne notifient personne.", sw(mentions)),
      h("button", { class: "btn primary block mt12", type: "submit" }, "📨 Envoyer")
    ),
    h("div", { class: "card" }, preview)
  );
}

async function pagePresence() {
  const s = await refreshStatus();
  const p = s.presence || { status: "online", type: "regarde", text: "" };
  const STATUSES = [["online", "🟢", "En ligne"], ["idle", "🌙", "Inactif"], ["dnd", "⛔", "Ne pas déranger"], ["invisible", "⚫", "Invisible"]];
  const TYPES = [["regarde", "Regarde"], ["joue", "Joue à"], ["ecoute", "Écoute"], ["participe", "Participe à"], ["perso", "Statut perso"]];
  let status = p.status;
  let type = p.type;
  const seg = (items, get, set, label = (i) => i[1]) => {
    const wrap = h("div", { class: "seg" });
    const render = () =>
      wrap.replaceChildren(...items.map((i) => h("button", { type: "button", class: get() === i[0] ? "active" : "", onclick: () => { set(i[0]); render(); } }, label(i))));
    render();
    return wrap;
  };
  const text = h("input", { value: p.text, maxlength: 128, placeholder: "ex : /help" });
  show(
    pageHead("Statut du bot", s.presence ? "Un statut fixe est actif." : "Le bot utilise son statut automatique (il change toutes les 20 secondes).",
      s.presence ? h("span", { class: "pill brand" }, "📌 Statut fixe") : h("span", { class: "pill" }, "🔁 Automatique")),
    h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          await act(e.submitter, () => api("/api/presence", { status, type, text: text.value }), "Statut mis à jour ✅");
          pagePresence();
        },
      },
      h("div", { class: "field" }, h("span", {}, "Statut"), seg(STATUSES, () => status, (v) => (status = v), (i) => `${i[1]} ${i[2]}`)),
      h("div", { class: "field" }, h("span", {}, "Activité"), seg(TYPES, () => type, (v) => (type = v))),
      field("Texte de l'activité", text, "Laisse vide pour n'afficher que le statut."),
      h(
        "div",
        { class: "actions" },
        h("button", { class: "btn primary", type: "submit" }, "✅ Appliquer"),
        h("button", { class: "btn", type: "button", onclick: async (e) => { await act(e.target, () => api("/api/presence", { reset: true }), "Statut automatique rétabli"); pagePresence(); } }, "🔁 Revenir au statut automatique")
      ),
      h("p", { class: "help mt12 mb0" }, "Le statut fixe dure jusqu'au prochain redémarrage du bot.")
    )
  );
}

async function pageConsole() {
  const box = h("div", { class: "console" });
  const all = [];
  let since = 0;
  let follow = true;
  let paused = false;
  let level = "all";
  const search = h("input", { type: "search", placeholder: "Filtrer les lignes…" });
  const pauseBtn = h("button", { class: "btn small", onclick: () => { paused = !paused; pauseBtn.textContent = paused ? "▶ Reprendre" : "⏸ Pause"; } }, "⏸ Pause");
  const levels = h("div", { class: "seg" });
  const renderLevels = () =>
    levels.replaceChildren(...[["all", "Tout"], ["warn", "⚠️ Alertes"], ["error", "❌ Erreurs"], ["panel", "🖥️ Panneau"]].map(([v, l]) =>
      h("button", { class: level === v ? "active" : "", onclick: () => { level = v; renderLevels(); redraw(); } }, l)));
  renderLevels();
  const matches = (l) => {
    if (level === "warn" && l.level !== "warn" && l.level !== "error") return false;
    if (level === "error" && l.level !== "error") return false;
    if (level === "panel" && !l.text.startsWith("[Panneau]")) return false;
    const q = search.value.trim().toLowerCase();
    return !q || l.text.toLowerCase().includes(q);
  };
  const line = (l) =>
    h("div", { class: l.level === "error" ? "error" : l.level === "warn" ? "warn" : l.text.startsWith("[Panneau]") ? "panel-line" : "" }, h("span", { class: "t" }, new Date(l.t).toLocaleTimeString("fr-FR") + "  "), l.text);
  const redraw = () => {
    const shown = all.filter(matches);
    box.replaceChildren(...(shown.length ? shown.map(line) : [h("div", { class: "t" }, "Aucune ligne à afficher.")]));
    box.scrollTop = box.scrollHeight;
  };
  search.addEventListener("input", redraw);
  box.addEventListener("scroll", () => (follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 30));
  show(
    pageHead("Console", "Ce que le bot écrit dans sa console, en direct (500 dernières lignes).", pauseBtn, h("button", { class: "btn small", onclick: () => { all.length = 0; redraw(); } }, "🧹 Vider")),
    h("div", { class: "console-bar" }, levels, h("div", { class: "grow search" }, search)),
    box
  );
  const poll = async () => {
    if (paused) return;
    const { lines } = await api(`/api/logs?since=${since}`);
    if (!lines.length) return;
    for (const l of lines) {
      since = l.id;
      all.push(l);
      if (matches(l)) {
        if (box.firstChild?.classList?.contains("t") && box.childNodes.length === 1) box.replaceChildren();
        box.append(line(l));
      }
    }
    while (all.length > 1000) all.shift();
    while (box.childNodes.length > 1000) box.firstChild.remove();
    if (follow) box.scrollTop = box.scrollHeight;
  };
  await poll();
  if (!all.length) redraw();
  // En direct via le flux d'événements ; on vérifie quand même toutes les 10 s au cas où
  pageCleanup.push(live.on("log", (l) => {
    if (paused || l.id <= since) return;
    since = l.id;
    all.push(l);
    if (all.length > 1000) all.shift();
    if (matches(l)) {
      if (box.childNodes.length === 1 && box.firstChild?.classList?.contains("t")) box.replaceChildren();
      box.append(line(l));
      while (box.childNodes.length > 1000) box.firstChild.remove();
      if (follow) box.scrollTop = box.scrollHeight;
    }
  }));
  logsTimer = setInterval(() => poll().catch(() => {}), live.connected ? 10000 : 2000);
}

/* ---------- Navigation ---------- */
async function router() {
  stopPolling();
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const page = parts[0] || "";
  const nav = { "": "dashboard", serveurs: "guilds", statut: "presence", console: "console", messages: "dms", historique: "history", sauvegarde: "backup" }[page] || "dashboard";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === nav));
  const titles = { dashboard: "Tableau de bord", guilds: "Serveurs", presence: "Statut du bot", console: "Console", dms: "Messages privés", history: "Historique", backup: "Sauvegarde" };
  document.title = `${titles[nav]} · Panneau du bot`;
  loading();
  try {
    if (page === "serveurs" && parts[1]) await pageGuild(parts[1], parts[2], parts[3]);
    else if (page === "historique") await pageHistory();
    else if (page === "messages") await pageDms(parts[1]);
    else if (page === "sauvegarde") await pageBackup();
    else if (page === "serveurs") await pageGuilds();
    else if (page === "statut") await pagePresence();
    else if (page === "console") await pageConsole();
    else await pageDashboard();
  } catch (e) {
    show(h("div", { class: "card" }, empty("😕", e.message), h("div", { class: "actions mt12" }, h("button", { class: "btn", onclick: router }, "Réessayer"))));
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => {
  if (!$("#app").classList.contains("hidden")) router();
});

let statusTimer = null;
async function start() {
  try {
    await refreshStatus();
  } catch {
    return showLogin();
  }
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  live.connect();
  refreshDmBadge();
  router();
  if (!statusTimer) statusTimer = setInterval(() => {
    if (!$("#app").classList.contains("hidden")) refreshStatus().catch(() => {});
  }, 30000);
}

/* ======================================================================
 * Onglet « Commandes » : exécuter les commandes slash du bot depuis le site
 * ====================================================================== */
const OPT = { SUB: 1, GROUP: 2, STRING: 3, INTEGER: 4, BOOLEAN: 5, USER: 6, CHANNEL: 7, ROLE: 8, MENTIONABLE: 9, NUMBER: 10, ATTACHMENT: 11 };
const CHANNEL_ICONS = { 0: "#", 2: "🔊", 4: "📁", 5: "📢", 13: "🎙️", 15: "💬" };
const lastChannelKey = (gid) => `panel:lastChannel:${gid}`;

function tabCommands(g) {
  const root = h("div", {}, h("div", { class: "grid two" }, h("div", { class: "skeleton" }), h("div", { class: "skeleton" })));
  api(`/api/guilds/${g.id}/commands`)
    .then((data) => root.replaceChildren(commandsView(g, data)))
    .catch((e) => root.replaceChildren(h("div", { class: "card" }, empty("😕", e.message))));
  return root;
}

function commandsView(g, data) {
  const defs = new Map(data.definitions.map((d) => [d.name, d]));
  const listBox = h("div", { class: "cmd-list" });
  const formBox = h("div", { class: "card cmd-form" }, empty("👈", "Choisis une commande dans la liste."));
  const results = h("div", { class: "cmd-results" });
  const search = h("input", { type: "search", placeholder: "Rechercher une commande…" });
  let selected = null;

  const renderList = () => {
    const q = search.value.trim().toLowerCase().replace(/^\//, "");
    const blocks = data.categories
      .map((cat) => {
        const cmds = cat.commands.filter((n) => !q || n.includes(q) || (defs.get(n)?.description || "").toLowerCase().includes(q));
        if (!cmds.length) return null;
        return h(
          "div",
          { class: "cmd-cat" },
          h("div", { class: "cmd-cat-title" }, `${cat.emoji} ${cat.name}`),
          cmds.map((n) =>
            h(
              "button",
              { class: `cmd-item ${selected === n ? "active" : ""}`, type: "button", onclick: () => { selected = n; renderList(); renderForm(n); } },
              h("span", { class: "cmd-name" }, `/${n}`),
              h("span", { class: "cmd-desc" }, defs.get(n)?.description || "")
            )
          )
        );
      })
      .filter(Boolean);
    listBox.replaceChildren(...(blocks.length ? blocks : [empty("🔍", "Aucune commande trouvée.")]));
  };
  search.addEventListener("input", renderList);

  function renderForm(name) {
    const def = defs.get(name);
    results.replaceChildren();
    // Sous-commandes (et groupes) à plat : "groupe sous-commande"
    const subs = [];
    for (const o of def.options || []) {
      if (o.type === OPT.SUB) subs.push({ group: null, sub: o.name, desc: o.description, options: o.options || [] });
      if (o.type === OPT.GROUP) for (const s of o.options || []) subs.push({ group: o.name, sub: s.name, desc: s.description, options: s.options || [] });
    }
    let current = subs[0] || { group: null, sub: null, options: def.options || [] };
    const fieldsBox = h("div");
    const inputs = new Map();

    const channel = channelSelect(g.channels, localStorage.getItem(lastChannelKey(g.id)), "— Choisir un salon —");
    channel.addEventListener("change", () => localStorage.setItem(lastChannelKey(g.id), channel.value));

    const renderFields = () => {
      inputs.clear();
      fieldsBox.replaceChildren(...current.options.map((o) => optionField(g, o, inputs)));
      if (!current.options.length) fieldsBox.append(h("p", { class: "help mb0" }, "Cette commande n'a pas d'option."));
    };
    const subSelect = subs.length
      ? h(
          "select",
          {
            onchange: (e) => {
              current = subs[Number(e.target.value)];
              subHelp.textContent = current.desc || "";
              renderFields();
            },
          },
          subs.map((s, i) => h("option", { value: i }, `${s.group ? s.group + " " : ""}${s.sub}`))
        )
      : null;
    const subHelp = h("div", { class: "help mt8 mb0" }, current.desc || "");
    renderFields();

    const runBtn = h("button", { class: "btn primary block mt12", type: "submit" }, `▶ Exécuter /${name}`);
    formBox.replaceChildren(
      h(
        "form",
        {
          onsubmit: async (e) => {
            e.preventDefault();
            const options = {};
            for (const [n, get] of inputs) {
              const v = get();
              if (v !== null && v !== "" && v !== undefined) options[n] = v;
            }
            results.replaceChildren(h("div", { class: "skeleton" }));
            try {
              const r = await act(runBtn, () =>
                api(`/api/guilds/${g.id}/commands/run`, { name, group: current.group, sub: current.sub, channelId: channel.value, options }), null);
              results.replaceChildren(renderRun(g, r));
            } catch (err) {
              results.replaceChildren(h("div", { class: "card run-error" }, `❌ ${err.message}`));
            }
          },
        },
        h("div", { class: "card-head" }, h("h2", {}, `/${name}`), h("span", { class: "pill" }, def.description || "")),
        h("div", { class: "executor" }, "Exécutée en tant que ", avatar(data.executor.avatar, "avatar tiny"), h("strong", {}, data.executor.name)),
        subSelect ? field("Sous-commande", h("div", {}, subSelect, subHelp)) : null,
        field("Salon où la commande est tapée", channel, "Les réponses publiques de la commande seront envoyées ici."),
        fieldsBox,
        runBtn
      ),
      results
    );
    if (window.innerWidth < 900) formBox.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  renderList();
  return h(
    "div",
    {},
    h(
      "div",
      { class: "card cmd-intro" },
      h("div", { class: "with-ico" }, h("div", { class: "ico" }, "⌨️"), h("div", {},
        h("div", { class: "title" }, "Exécute les commandes du bot comme si tu les tapais sur Discord"),
        h("div", { class: "desc" }, `Exécutées en tant que ${data.executor.name}. Les réponses privées s'affichent ici, les réponses publiques sont postées dans le salon choisi.`)))
    ),
    h("div", { class: "cmd-layout mt14" }, h("div", { class: "card cmd-side" }, h("div", { class: "search" }, search), listBox), formBox)
  );
}

/** Crée le champ adapté au type d'une option de commande. */
function optionField(g, o, inputs) {
  const label = `${o.name}${o.required ? " *" : ""}`;
  const help = o.description;
  if (o.choices?.length) {
    const sel = h("select", {}, o.required ? null : h("option", { value: "" }, "— Aucun —"), o.choices.map((c) => h("option", { value: c.value }, c.name)));
    inputs.set(o.name, () => (sel.value === "" ? null : o.type === OPT.STRING ? sel.value : Number(sel.value)));
    return field(label, sel, help);
  }
  switch (o.type) {
    case OPT.STRING: {
      const long = (o.max_length || 0) > 200 || /message|texte|contenu|description|raison/i.test(o.name);
      const input = long ? h("textarea", { maxlength: o.max_length || 6000 }) : h("input", { maxlength: o.max_length || 6000, placeholder: o.autocomplete ? "Tape la valeur (ID…)" : "" });
      inputs.set(o.name, () => input.value);
      return field(label, input, help);
    }
    case OPT.INTEGER:
    case OPT.NUMBER: {
      const input = h("input", { type: "number", step: o.type === OPT.INTEGER ? 1 : "any", min: o.min_value, max: o.max_value });
      inputs.set(o.name, () => (input.value === "" ? null : Number(input.value)));
      return field(label, input, help);
    }
    case OPT.BOOLEAN: {
      const sel = h("select", {}, h("option", { value: "" }, "— Non précisé —"), h("option", { value: "true" }, "Oui"), h("option", { value: "false" }, "Non"));
      inputs.set(o.name, () => (sel.value === "" ? null : sel.value === "true"));
      return field(label, sel, help);
    }
    case OPT.USER:
    case OPT.MENTIONABLE: {
      const picker = memberPicker(g);
      inputs.set(o.name, picker.get);
      return field(label, picker.el, help);
    }
    case OPT.CHANNEL: {
      const list = g.allChannels.filter((c) => !o.channel_types?.length || o.channel_types.includes(c.type));
      const sel = h("select", {}, h("option", { value: "" }, "— Choisir —"), list.map((c) => h("option", { value: c.id }, `${CHANNEL_ICONS[c.type] || "#"} ${c.name}${c.category ? `  (${c.category})` : ""}`)));
      inputs.set(o.name, () => sel.value || null);
      return field(label, sel, help);
    }
    case OPT.ROLE: {
      const sel = h("select", {}, h("option", { value: "" }, "— Choisir un rôle —"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id }, `@${r.name}`)));
      inputs.set(o.name, () => sel.value || null);
      return field(label, sel, help);
    }
    case OPT.ATTACHMENT: {
      let file = null;
      const info = h("div", { class: "muted small" });
      const input = h("input", { type: "file", accept: /image/i.test(`${o.name} ${o.description}`) ? "image/*" : undefined });
      input.addEventListener("change", () => {
        const f = input.files?.[0];
        file = null;
        info.textContent = "";
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) { input.value = ""; return toast("Fichier trop gros (8 Mo maximum)", false); }
        const reader = new FileReader();
        reader.onload = () => { file = { name: f.name, data: reader.result }; info.textContent = `📎 ${f.name} (${Math.round(f.size / 1024)} Ko)`; };
        reader.readAsDataURL(f);
      });
      inputs.set(o.name, () => file);
      return field(label, h("div", {}, input, info), help);
    }
    default:
      return null;
  }
}

/** Champ de recherche de membre (par pseudo ou ID). */
function memberPicker(g) {
  let value = null;
  const input = h("input", { placeholder: "Pseudo ou ID du membre…", autocomplete: "off" });
  const menu = h("div", { class: "picker-menu hidden" });
  const chosen = h("div", { class: "picker-chosen hidden" });
  let timer;
  const choose = (m) => {
    value = m.id;
    input.classList.add("hidden");
    menu.classList.add("hidden");
    chosen.classList.remove("hidden");
    chosen.replaceChildren(
      h("span", { class: "chip" }, avatar(m.avatar, "avatar tiny"), `${m.display || m.name} `, h("span", { class: "muted" }, m.name),
        h("button", { type: "button", title: "Changer", onclick: () => { value = null; chosen.classList.add("hidden"); input.classList.remove("hidden"); input.value = ""; input.focus(); } }, "×"))
    );
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    value = /^\d{15,22}$/.test(q) ? q : null; // un ID tapé directement est accepté
    if (q.length < 2) return menu.classList.add("hidden");
    timer = setTimeout(async () => {
      const list = await api(`/api/guilds/${g.id}/members?q=${encodeURIComponent(q)}`).catch(() => []);
      menu.replaceChildren(
        ...(list.length
          ? list.map((m) => h("button", { type: "button", class: "picker-item", onclick: () => choose(m) }, avatar(m.avatar, "avatar sm"),
              h("div", {}, h("div", { class: "bold" }, m.display || m.name, m.bot ? " 🤖" : ""), h("div", { class: "muted small" }, m.inGuild ? m.name : `${m.name} · pas sur le serveur`))))
          : [h("div", { class: "picker-empty" }, "Aucun membre trouvé")])
      );
      menu.classList.remove("hidden");
    }, 250);
  });
  input.addEventListener("blur", () => setTimeout(() => menu.classList.add("hidden"), 200));
  return { el: h("div", { class: "picker" }, input, chosen, menu), get: () => value };
}

/** Affiche le résultat d'une commande, façon Discord. */
function renderRun(g, r) {
  g._mentions = { ...(g._mentions || {}), ...(r.mentions || {}) };
  const box = h("div", { class: "card run-box" });
  box.append(h("div", { class: "card-head" }, h("h3", { class: "m0" }, `Résultat de ${r.command}`), r.error ? h("span", { class: "pill off" }, "Erreur") : h("span", { class: "pill ok" }, "Exécutée")));
  if (r.error) box.append(h("div", { class: "run-error" }, `❌ ${r.error}`));
  if (!r.outputs.length && !r.error) box.append(h("p", { class: "muted" }, r.pending ? "La commande est encore en cours…" : "La commande n'a rien répondu."));
  for (const o of r.outputs) {
    box.append(
      h("div", { class: "preview-label mt12" },
        o.kind === "private" ? "🔒 Réponse visible seulement par toi" : h("span", {}, `📢 Publié dans #${o.channel} · `, h("a", { href: o.url, target: "_blank", rel: "noopener" }, "voir sur Discord"))),
      h("div", { class: "preview" }, discordMessage(g, o))
    );
  }
  if (r.pending) box.append(h("p", { class: "help mt12 mb0" }, "⏳ La commande continue en arrière-plan (elle est longue). Regarde la console ou Discord pour la suite."));
  return box;
}

function discordMessage(g, o) {
  const s = lastStatus || {};
  const body = h("div", {}, h("div", {}, h("span", { class: "author" }, (s.tag || "Bot").split("#")[0]), h("span", { class: "tag" }, "APP"), h("span", { class: "time" }, "à l'instant")));
  if (o.content) body.append(h("div", { class: "text" }, md(g, o.content)));
  for (const e of o.embeds) body.append(discordEmbed(g, e));
  for (const img of o.images || []) body.append(h("a", { href: img.src, download: img.name, title: "Télécharger l'image" }, h("img", { class: "dattach", src: img.src, alt: img.name })));
  if (o.files) body.append(h("div", { class: "muted small mt8" }, `📎 ${o.files} fichier(s) / image(s) joint(s)`));
  if (o.components) body.append(h("div", { class: "muted small mt8" }, "🔘 Boutons ou menus : utilisables sur Discord"));
  return h("div", { class: "dmsg" }, avatar(s.avatar), body);
}

function discordEmbed(g, e) {
  const el = h("div", { class: "dembed" });
  if (e.color !== undefined && e.color !== null) el.style.borderLeftColor = `#${Number(e.color).toString(16).padStart(6, "0")}`;
  const main = h("div", { class: "dembed-main" });
  if (e.author?.name) main.append(h("div", { class: "eauthor" }, e.author.icon_url ? avatar(e.author.icon_url, "avatar tiny") : null, e.author.name));
  if (e.title) main.append(h("div", { class: "etitle" }, md(g, e.title)));
  if (e.description) main.append(h("div", { class: "text" }, md(g, e.description)));
  if (e.fields?.length)
    main.append(h("div", { class: "efields" }, e.fields.map((f) => h("div", { class: `efield ${f.inline ? "inline" : ""}` }, h("div", { class: "efname" }, md(g, f.name)), h("div", { class: "text" }, md(g, f.value))))));
  if (e.image?.url) main.append(h("img", { class: "eimage", src: e.image.url, alt: "" }));
  if (e.footer?.text || e.timestamp)
    main.append(h("div", { class: "efooter" }, [e.footer?.text, e.timestamp ? new Date(e.timestamp).toLocaleString("fr-FR") : null].filter(Boolean).join(" • ")));
  el.append(main);
  if (e.thumbnail?.url) el.append(h("img", { class: "ethumb", src: e.thumbnail.url, alt: "" }));
  return el;
}

/** Mini rendu du Markdown Discord (gras, code, mentions, dates, petites lignes). */
function md(g, text) {
  const frag = document.createDocumentFragment();
  const parts = String(text).split(/```(?:\w*\n)?([\s\S]*?)```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) return frag.append(h("pre", { class: "dcode" }, part));
    part.split("\n").forEach((line, li, arr) => {
      let small = false;
      let heading = 0;
      if (line.startsWith("-# ")) { small = true; line = line.slice(3); }
      const hm = line.match(/^(#{1,3}) (.*)$/);
      if (hm) { heading = hm[1].length; line = hm[2]; }
      if (line.startsWith("> ")) line = "▎ " + line.slice(2);
      const container = heading ? h("span", { class: `dhead dh${heading}` }) : small ? h("span", { class: "dsub" }) : document.createDocumentFragment();
      inline(g, line, container);
      frag.append(container);
      if (li < arr.length - 1) frag.append(document.createElement("br"));
    });
  });
  return frag;
}
function inline(g, line, into) {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|<@!?\d+>|<@&\d+>|<#\d+>|<t:\d+(?::[a-zA-Z])?>|<\/[\w ]+:\d+>|<a?:\w+:\d+>|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > last) into.append(line.slice(last, m.index));
    const t = m[0];
    let node;
    if (t.startsWith("**")) node = h("strong", {}, t.slice(2, -2));
    else if (t.startsWith("`")) node = h("code", { class: "dinline" }, t.slice(1, -1));
    else if (t.startsWith("<@&")) node = h("span", { class: "dmention" }, `@${g.roles.find((r) => r.id === t.slice(3, -1))?.name || "rôle"}`);
    else if (t.startsWith("<@")) {
      const id = t.replace(/\D/g, "");
      node = h("span", { class: "dmention" }, `@${g._mentions?.[id] ?? (id === lastStatus?.id ? (lastStatus.tag || "bot").split("#")[0] : "membre")}`);
    }
    else if (t.startsWith("<#")) node = h("span", { class: "dmention" }, `#${g.allChannels.find((c) => c.id === t.slice(2, -1))?.name || "salon"}`);
    else if (t.startsWith("<t:")) {
      const [, ts, style] = t.match(/<t:(\d+)(?::(\w))?>/);
      const d = new Date(Number(ts) * 1000);
      node = h("span", { class: "dtime" }, style === "R" ? relative(d) : d.toLocaleString("fr-FR"));
    } else if (t.startsWith("</")) node = h("span", { class: "dmention" }, t.slice(1, t.lastIndexOf(":")));
    else if (/^<a?:/.test(t)) node = `:${t.split(":")[1]}:`;
    else {
      const [, label, href] = t.match(/\[([^\]]+)\]\(([^)]+)\)/);
      node = /^https?:\/\//.test(href) ? h("a", { href, target: "_blank", rel: "noopener" }, label) : label;
    }
    into.append(node);
    last = m.index + t.length;
  }
  if (last < line.length) into.append(line.slice(last));
}
function relative(d) {
  const diff = (d.getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const [n, unit] = abs < 60 ? [abs, "seconde"] : abs < 3600 ? [abs / 60, "minute"] : abs < 86400 ? [abs / 3600, "heure"] : [abs / 86400, "jour"];
  const v = Math.round(n);
  const txt = `${v} ${unit}${v > 1 ? "s" : ""}`;
  return diff >= 0 ? `dans ${txt}` : `il y a ${txt}`;
}

/* ======================================================================
 * Temps réel : statut du bot et console poussés par le serveur
 * ====================================================================== */
const live = {
  es: null,
  connected: false,
  handlers: { status: new Set(), log: new Set(), dm: new Set() },
  connect() {
    if (this.es || !window.EventSource) return;
    const es = new EventSource("/api/events");
    this.es = es;
    for (const ev of ["status", "log", "dm"]) {
      es.addEventListener(ev, (e) => {
        this.connected = true;
        let d;
        try { d = JSON.parse(e.data); } catch { return; }
        if (ev === "status") paintStatus(d);
        if (ev === "dm") onDmEvent(d);
        this.handlers[ev].forEach((fn) => fn(d));
      });
    }
    es.onerror = () => { this.connected = false; };
  },
  close() {
    this.es?.close();
    this.es = null;
    this.connected = false;
  },
  on(ev, fn) {
    this.handlers[ev].add(fn);
    return () => this.handlers[ev].delete(fn);
  },
};

/* ======================================================================
 * Petits outils communs
 * ====================================================================== */
const fmtDate = (ts, withTime = false) => (ts ? new Date(ts).toLocaleString("fr-FR", withTime ? { dateStyle: "short", timeStyle: "short" } : { dateStyle: "medium" }) : "—");
function fmtDuration(ms) {
  if (!ms) return "";
  const parts = [];
  for (const [u, size] of [["j", 864e5], ["h", 36e5], ["min", 6e4]]) {
    const n = Math.floor(ms / size);
    if (n) parts.push(`${n} ${u}`);
    ms -= n * size;
  }
  return parts.join(" ");
}
const ACTION_LABEL = { mute: "🔇 mute", kick: "👢 expulsion", ban: "🔨 bannissement" };

/** Carte « Discussion IA » : état des réponses du bot quand on lui parle. */
function iaCard() {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  api("/api/ia").then((d) => {
    if (!d.available) return card.remove();
    const state = !d.enabled ? ["Désactivée", ""] : d.hasKey ? [`Active · ${d.model}`, "ok"] : ["Sans clé (réponse simple)", ""];
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🤖 Discussion IA"), h("span", { class: `pill ${state[1]}` }, state[0])),
      h("p", { class: "muted" }, "Le bot répond quand on le mentionne, qu'on écrit « uhq bot » ou qu'on répond à un de ses messages. Avec la clé OpenAI, il répond avec l'IA ; sans clé, il répond « tape /aide ». Limite : une question toutes les 5 s et 30 par heure par membre."),
      h("div", { class: "grid three" },
        stat("💬", "Réponses IA depuis le démarrage", fr(d.answered)),
        stat("⚠️", "Erreurs", fr(d.errors)),
        stat("🕒", "Dernière réponse", d.lastAt ? fmtDate(d.lastAt, true) : "—")),
      d.lastError ? h("p", { class: "warn-text small mt8" }, `Dernière erreur : ${d.lastError}`) : null,
      !d.hasKey && d.enabled ? h("p", { class: "warn-text small mt8" }, "⚠️ Ajoute OPENAI_API_KEY dans les variables d'environnement de Render pour activer l'IA.") : null,
    ].filter(Boolean));
  }).catch(() => card.remove());
  return card;
}

/** Carte « Images IA » : générer une image et la poster dans un salon. */
function imageCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  api(`/api/guilds/${g.id}/image`).then((d) => {
    if (!d.available) return card.remove();
    const prompt = h("textarea", { rows: 2, maxlength: 1000, placeholder: "Ex. un chat astronaute sur la Lune, style dessin animé" });
    const channel = channelSelect(g.channels, null, "— Salon où poster —");
    const format = h("select", {}, [["carre", "Carré"], ["paysage", "Paysage"], ["portrait", "Portrait"]].map(([v, l]) => h("option", { value: v }, l)));
    const go = h("button", { class: "btn primary", disabled: !d.enabled }, "🎨 Générer et poster");
    const preview = h("div", { class: "mt12" });
    go.addEventListener("click", async () => {
      if (!channel.value) return toast("Choisis un salon", false);
      preview.replaceChildren(h("p", { class: "muted" }, "⏳ Génération en cours (jusqu'à une minute)…"));
      const r = await act(go, () => api(`/api/guilds/${g.id}/image`, { prompt: prompt.value, channelId: channel.value, format: format.value }), "Image postée").catch(() => null);
      preview.replaceChildren(...(r ? [r.image ? h("img", { src: r.image, alt: prompt.value, class: "ai-preview" }) : null, h("a", { href: r.url, target: "_blank", rel: "noopener" }, "Voir le message sur Discord")].filter(Boolean) : []));
    });
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🎨 Images IA"), h("span", { class: `pill ${d.enabled ? "ok" : ""}` }, d.enabled ? `Actif · ${d.model}` : "Clé manquante")),
      h("p", { class: "muted" }, `Sur Discord : /image description, ou « uhq bot dessine … ». Limites : ${d.perHour} images par heure et par membre, ${d.perDay} par jour pour le serveur (sans limite pour le staff). Chaque image coûte quelques centimes sur le compte OpenAI.`),
      !d.enabled ? h("p", { class: "warn-text" }, "⚠️ Ajoute OPENAI_API_KEY dans les variables d'environnement de Render.") : null,
      d.lastError ? h("p", { class: "warn-text small" }, `Dernière erreur d'OpenAI : ${d.lastError}`) : null,
      field("Description", prompt),
      h("div", { class: "grid two" }, field("Salon", channel), field("Format", format)),
      h("div", { class: "mt8" }, go),
      preview,
    ].filter(Boolean));
  }).catch(() => card.remove());
  return card;
}

/** Carte « Vote de fame » : salon, fréquence, vote en cours, derniers résultats. */
function fameCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/votefame`).then(render).catch(() => card.remove());
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/votefame`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, d.channelId, "— Salon des votes —");
    const interval = h("select", {}, d.intervals.map((i) => h("option", { value: String(i.value), selected: i.value === d.intervalMin }, `Toutes les ${i.label}`)));
    const enabled = h("input", { type: "checkbox", checked: d.enabled });
    const saveBtn = h("button", { class: "btn primary" }, "💾 Enregistrer");
    saveBtn.addEventListener("click", () => {
      if (enabled.checked && !channel.value) return toast("Choisis un salon", false);
      send(saveBtn, { channelId: channel.value || null, intervalMin: Number(interval.value), enabled: enabled.checked }, "Vote de fame enregistré");
    });
    const picker = memberPicker(g);
    const launch = h("button", { class: "btn" }, "🎲 Lancer un vote maintenant");
    launch.addEventListener("click", () => {
      if (!d.channelId && !channel.value) return toast("Choisis et enregistre d'abord un salon", false);
      send(launch, { action: "lancer", userId: picker.get() || null }, "Vote lancé");
    });
    const finish = d.current ? h("button", { class: "btn small danger" }, "Finir le vote") : null;
    finish?.addEventListener("click", () => send(finish, { action: "finir" }, "Vote terminé, résultat posté"));
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🌟 Vote de fame"), h("span", { class: `pill ${d.enabled ? "ok" : ""}` }, d.enabled ? "Actif" : "En pause")),
      h("p", { class: "muted" }, "Le bot poste la carte de profil d'un membre au hasard. Les membres notent avec 1, 2, 5, 7 ou 10 (un vote par personne). À la fin, il calcule la moyenne et dit si la personne a de la fame. Sur Discord : /votefame config, /votefame maintenant."),
      d.emojisCreated < 5 ? h("p", { class: "warn-text small" }, `⚠️ ${d.emojisCreated}/5 emojis de vote créés : il manque de la place dans les emojis du serveur (le bot utilise 1️⃣ 2️⃣ 5️⃣ 7️⃣ 🔟 en attendant).`) : null,
      d.current ? h("div", { class: "row-item mb12" }, avatar(d.current.user.avatar, "avatar sm"),
        h("div", { class: "grow" }, h("div", { class: "bold" }, `Vote en cours : ${d.current.user.name}`),
          h("div", { class: "muted small" }, `Fin le ${fmtDate(d.current.endsAt, true)} · `, h("a", { href: d.current.url, target: "_blank", rel: "noopener" }, "voir"))), finish) : null,
      h("div", { class: "grid three" }, field("Salon", channel), field("Nouvelle personne", interval), h("label", { class: "check mt12" }, sw(enabled), h("span", {}, "Votes automatiques"))),
      h("div", { class: "mt8" }, saveBtn),
      h("h3", { class: "mt14" }, "Lancer un vote tout de suite"),
      field("Membre (vide = au hasard)", picker.el),
      h("div", { class: "mt8" }, launch),
      d.history.length ? h("div", {}, h("h3", { class: "mt14" }, "Derniers résultats"),
        h("div", { class: "rows" }, d.history.map((x) => h("div", { class: "row-item" }, avatar(x.user.avatar, "avatar sm"),
          h("div", { class: "grow" }, h("div", { class: "bold" }, x.user.name), h("div", { class: "muted small" }, `${x.count ? `${String(x.avg.toFixed(1)).replace(".", ",")}/10 · ${plural(x.count, "vote")}` : "aucun vote"} · ${fmtDate(x.at, true)}`)),
          h("span", { class: `pill ${x.fame ? "ok" : ""} nowrap` }, x.count ? (x.label ?? (x.fame ? "🌟 a de la fame" : "❌ pas de fame")) : "—"))))) : null,
    ].filter(Boolean));
  };
  load();
  return card;
}

/** Carte « Sommes-nous legit ? » : poster le message de vote et voir les résultats. */
function legitCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/arewelegit`).then(render).catch(() => card.remove());
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, null, "— Choisir un salon —");
    const text = h("textarea", { rows: 2, maxlength: 1000, placeholder: "✅ = Yes\n❌ = No (ban without proof)   (texte par défaut)" });
    const go = h("button", { class: "btn primary" }, "📣 Poster le message");
    go.addEventListener("click", async () => {
      if (!channel.value) return toast("Choisis un salon", false);
      const r = await act(go, () => api(`/api/guilds/${g.id}/arewelegit`, { channelId: channel.value, text: text.value.trim() || null }), "Message posté").catch(() => null);
      if (r) render(r);
    });
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "✅ Are we legit?")),
      h("p", { class: "muted" }, "Poste « Are we legit? » avec ta bannière, ta photo et les réactions ✅ / ❌. Une réaction ❌ est retirée tout de suite et ouvre un ticket avec la personne et le staff (« On scam ? Pas de preuve = ban »). Sur Discord : /arewelegit."),
      h("div", { class: "grid two" }, field("Salon", channel), field("Texte", text)),
      h("div", { class: "mt8" }, go),
      d.polls.length ? h("div", {}, h("h3", { class: "mt14" }, `Messages postés (${d.polls.length})`),
        h("div", { class: "rows" }, d.polls.map((x) => {
          const total = x.yes + x.no;
          const pct = total ? Math.round((x.yes / total) * 100) : 0;
          return h("div", { class: "row-item" },
            h("div", { class: "num" }, total ? `${pct}%` : "—"),
            h("div", { class: "grow" }, h("div", { class: "bold" }, `#${x.channel ?? x.channelId}`),
              h("div", { class: "muted small" }, `✅ ${fr(x.yes)} legit · ❌ ${fr(x.no)} pas legit (tickets)`)),
            h("a", { class: "btn small ghost", href: x.url, target: "_blank", rel: "noopener" }, "Voir"));
        }))) : null,
    ].filter(Boolean));
  };
  load();
  return card;
}

/** Carte « Sondages » : créer un sondage (2 à 10 choix, durée) et suivre les résultats. */
function pollCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/sondages`).then(render).catch(() => card.remove());
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/sondages`, body), msg).catch(() => null);
    if (r) render(r);
    return r;
  };
  let draft = { question: "", choices: ["", ""], duration: "1h", channelId: "", multi: false };
  const render = (d) => {
    if (!d.available) return card.remove();
    const question = h("input", { placeholder: "Ex. : Quel prochain giveaway ?", maxlength: 240, value: draft.question });
    question.addEventListener("input", () => (draft.question = question.value));
    const choicesBox = h("div", { class: "poll-choices" });
    const drawChoices = () => {
      choicesBox.replaceChildren(...draft.choices.map((c, i) => {
        const input = h("input", { placeholder: `Choix ${i + 1}`, maxlength: 80, value: c });
        input.addEventListener("input", () => (draft.choices[i] = input.value));
        return h("div", { class: "row-inline" }, h("span", { class: "poll-letter" }, String.fromCharCode(65 + i)), input,
          draft.choices.length > 2 ? h("button", { class: "btn small ghost", title: "Retirer", onclick: () => { draft.choices.splice(i, 1); drawChoices(); } }, "✕") : null);
      }), draft.choices.length < 10 ? h("button", { class: "btn small", onclick: () => { draft.choices.push(""); drawChoices(); } }, "➕ Ajouter un choix") : null);
    };
    drawChoices();
    const duration = h("input", { value: draft.duration, placeholder: "30m, 2h, 1j, 1j12h…" });
    duration.addEventListener("input", () => (draft.duration = duration.value));
    const presets = h("div", { class: "row-inline mt8" }, ["10m", "1h", "6h", "1j", "3j", "7j"].map((v) => h("button", { class: "btn small ghost", onclick: () => { duration.value = draft.duration = v; } }, v)));
    const channel = channelSelect(g.channels, draft.channelId, "— Salon du sondage —");
    channel.addEventListener("change", () => (draft.channelId = channel.value));
    const multi = h("input", { type: "checkbox", checked: draft.multi });
    multi.addEventListener("change", () => (draft.multi = multi.checked));
    const go = h("button", { class: "btn primary" }, "📊 Lancer le sondage");
    go.addEventListener("click", async () => {
      const choices = draft.choices.map((c) => c.trim()).filter(Boolean);
      if (!draft.question.trim()) return toast("Écris une question", false);
      if (choices.length < 2) return toast("Il faut au moins 2 choix", false);
      if (!channel.value) return toast("Choisis un salon", false);
      const r = await send(go, { question: draft.question, choices, duration: draft.duration, channelId: channel.value, multi: draft.multi }, "Sondage lancé");
      if (r) draft = { question: "", choices: ["", ""], duration: draft.duration, channelId: channel.value, multi: draft.multi };
      if (r) render(r);
    });
    const pollRow = (p) => {
      const total = p.totalVotes || 0;
      return h("div", { class: "poll-item" },
        h("div", { class: "card-head" }, h("div", {}, h("div", { class: "bold" }, `📊 ${p.question}`),
          h("div", { class: "muted small" }, `${plural(p.voters, "votant")} · ${p.ended ? `terminé le ${fmtDate(p.endsAt, true)}` : `fin le ${fmtDate(p.endsAt, true)}`}${p.multi ? " · plusieurs choix" : ""} · `, h("a", { href: p.url, target: "_blank", rel: "noopener" }, "voir"))),
          p.ended ? h("span", { class: "pill" }, "Terminé") : h("button", { class: "btn small", onclick: (e) => confirm(`Terminer maintenant « ${p.question} » ?`) && send(e.currentTarget, { action: "terminer", messageId: p.messageId }, "Sondage terminé") }, "⏹ Terminer")),
        h("div", { class: "poll-bars" }, p.choices.map((c, i) => {
          const pct = total ? Math.round((c.votes / total) * 100) : 0;
          return h("div", { class: `poll-bar ${c.winner ? "win" : ""}` },
            (() => { const fill = h("div", { class: "poll-fill" }); fill.style.width = `${pct}%`; return fill; })(),
            h("span", { class: "poll-label" }, `${String.fromCharCode(65 + i)} · ${c.label}${c.winner ? " 🏆" : ""}`),
            h("span", { class: "poll-num" }, `${pct} % · ${c.votes}`));
        })));
    };
    const active = d.polls.filter((p) => !p.ended);
    const ended = d.polls.filter((p) => p.ended);
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "📊 Sondages"), h("span", { class: `pill ${active.length ? "ok" : ""}` }, `${active.length} en cours`)),
      h("p", { class: "muted" }, "2 à 10 choix, vote par boutons (un vote par personne, ou plusieurs si tu l'autorises). Les résultats se mettent à jour en direct et le gagnant est annoncé à la fin. Sur Discord : /sondage creer."),
      field("Question", question),
      field("Choix", choicesBox),
      h("div", { class: "grid two" }, field("Durée", h("div", {}, duration, presets), "De 1 minute à 30 jours."), field("Salon", channel)),
      h("label", { class: "check mt8" }, sw(multi), h("span", {}, "Autoriser à voter pour plusieurs choix")),
      h("div", { class: "mt8" }, go),
      active.length ? h("div", { class: "mt14" }, h("h3", { class: "m0" }, "En cours"), ...active.map(pollRow)) : null,
      ended.length ? h("details", { class: "mt14" }, h("summary", {}, `Terminés (${ended.length})`), ...ended.slice(0, 10).map(pollRow)) : null,
    ].filter(Boolean));
  };
  load();
  const timer = setInterval(() => (card.isConnected ? !card.contains(document.activeElement) && load() : clearInterval(timer)), 15e3);
  return card;
}

/** Carte « Suggestions » : salon, staff, mode auto, et décisions depuis le site. */
function suggestionsCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const STATUS = { pending: ["⏳ En attente", "brand"], accepted: ["✅ Acceptée", "ok"], refused: ["❌ Refusée", "off"] };
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/suggestions`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, d.channelId, "— Salon des suggestions —");
    const role = h("select", {}, h("option", { value: "" }, "Ceux qui peuvent gérer les messages"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id, selected: r.id === d.roleId }, `@${r.name}`)));
    const auto = h("input", { type: "checkbox", checked: d.auto });
    const saveBtn = h("button", { class: "btn primary" }, "💾 Enregistrer");
    saveBtn.addEventListener("click", () => send(saveBtn, { channelId: channel.value || null, roleId: role.value, auto: auto.checked }, "Suggestions réglées"));
    const pending = d.suggestions.filter((x) => x.status === "pending");
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "💡 Suggestions"),
        h("span", { class: `pill ${d.channelId ? "ok" : ""}` }, d.channelId ? `${pending.length} en attente` : "Pas encore réglé")),
      h("p", { class: "muted" }, "Les membres proposent des idées avec /suggestion proposer (ou en écrivant directement dans le salon en mode auto). Tout le monde vote 👍 / 👎, le staff accepte ou refuse avec les boutons, et l'auteur est prévenu en MP."),
      h("div", { class: "grid two" }, field("Salon", channel), field("Staff qui accepte ou refuse", role)),
      h("div", { class: "row-item" }, h("div", { class: "grow" }, h("div", { class: "bold" }, "Mode auto"), h("div", { class: "muted small" }, "Tout message écrit dans le salon devient une suggestion")), sw(auto)),
      h("div", { class: "mt8" }, saveBtn),
      d.suggestions.length ? h("h3", { class: "mt14" }, `Dernières suggestions (${d.total} au total)`) : null,
      d.suggestions.length ? h("div", { class: "rows" }, d.suggestions.slice(0, 20).map((x) => h("div", { class: "row-item sugg-row" },
        avatar(x.author?.avatar, "avatar sm"),
        h("div", { class: "grow" },
          h("div", { class: "bold" }, `n°${x.number} · ${x.author?.name ?? x.authorId}`),
          h("div", { class: "sugg-text" }, x.text),
          h("div", { class: "muted small" }, `👍 ${x.up} · 👎 ${x.down}${x.reason ? ` · Réponse : ${x.reason}` : ""}`)),
        h("div", { class: "sugg-actions" },
          h("span", { class: `pill ${STATUS[x.status][1]}` }, STATUS[x.status][0]),
          x.status === "pending" ? h("button", { class: "btn small", onclick: (e) => { const r = prompt("Réponse (facultatif) :", ""); if (r !== null) send(e.currentTarget, { action: "accepter", messageId: x.messageId, reason: r }, "Suggestion acceptée"); } }, "✅ Accepter") : null,
          x.status === "pending" ? h("button", { class: "btn small ghost", onclick: (e) => { const r = prompt("Raison du refus (facultatif) :", ""); if (r !== null) send(e.currentTarget, { action: "refuser", messageId: x.messageId, reason: r }, "Suggestion refusée"); } }, "❌ Refuser") : null,
          h("a", { class: "btn small ghost", href: x.url, target: "_blank", rel: "noopener" }, "Voir"))))) : null,
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/suggestions`).then(render).catch(() => card.remove());
  return card;
}

/** Carte « Annonces programmées » : écrire une annonce, choisir la date et la répétition. */
function annoncesCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/annonces`, body), msg).catch(() => null);
    if (r) render(r);
    return r;
  };
  const pad = (n) => String(n).padStart(2, "0");
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, "", "— Choisir un salon —");
    const content = h("textarea", { rows: 4, maxlength: 2000, placeholder: "Texte de l'annonce…" });
    const soon = new Date(Date.now() + 36e5);
    const when = h("input", { type: "datetime-local", value: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:00` });
    const repeat = h("select", {}, [["none", "Une seule fois"], ["hourly", "Chaque heure"], ["daily", "Chaque jour"], ["weekly", "Chaque semaine"]].map(([v, l]) => h("option", { value: v }, l)));
    const title = h("input", { maxlength: 256, placeholder: "(facultatif) l'annonce sera dans un encadré" });
    const color = h("input", { type: "color", value: "#5865f2" });
    const useColor = h("input", { type: "checkbox" });
    const image = h("input", { placeholder: "(facultatif) https://…image.png" });
    const mention = h("select", {}, h("option", { value: "" }, "Aucune"), h("option", { value: "everyone" }, "@everyone"), h("option", { value: "here" }, "@here"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id }, `@${r.name}`)));
    const go = h("button", { class: "btn primary" }, "🗓️ Programmer");
    go.addEventListener("click", async () => {
      if (!channel.value) return toast("Choisis un salon", false);
      if (!content.value.trim()) return toast("Écris le texte de l'annonce", false);
      if (!when.value) return toast("Choisis la date et l'heure", false);
      const r = await send(go, { channelId: channel.value, content: content.value, when: when.value, repeat: repeat.value, title: title.value.trim(), color: useColor.checked || title.value.trim() ? color.value : "", image: image.value.trim(), mention: mention.value }, "Annonce programmée");
      if (r) content.value = "";
    });
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🗓️ Annonces programmées"), h("span", { class: `pill ${d.annonces.length ? "ok" : ""}` }, `${d.annonces.length} prévue${d.annonces.length > 1 ? "s" : ""}`)),
      h("p", { class: "muted" }, "Le bot envoie l'annonce à l'heure choisie (heure de Paris), une fois ou en boucle. Sur Discord : /annonce programmer."),
      h("div", { class: "grid two" }, field("Salon", channel), field("Date et heure (Paris)", when)),
      field("Message", content, "Un titre, une couleur ou une image mettent l'annonce dans un encadré."),
      h("div", { class: "grid two" }, field("Répéter", repeat), field("Mentionner", mention)),
      h("div", { class: "grid two" }, field("Titre", title), field("Image", image)),
      field("Couleur de l'encadré", h("div", { class: "vw-inline" }, color, h("label", { class: "muted small" }, useColor, " utiliser cette couleur"))),
      h("div", { class: "mt8" }, go),
      d.annonces.length ? h("h3", { class: "mt14" }, "Prévues") : null,
      d.annonces.length ? h("div", { class: "rows" }, d.annonces.map((a) => h("div", { class: "row-item sugg-row" },
        h("div", { class: "grow" },
          h("div", { class: "bold" }, `${a.nextText} · #${a.channelName ?? "?"}`),
          h("div", { class: "muted small" }, `${a.repeatText}${a.sent ? ` · envoyée ${a.sent} fois` : ""}${a.mention ? " · avec mention" : ""}${a.lastError ? ` · ⚠️ ${a.lastError}` : ""}`),
          h("div", { class: "sugg-text" }, a.title ? `${a.title} — ${a.content}` : a.content)),
        h("div", { class: "sugg-actions" },
          h("button", { class: "btn small", onclick: (e) => confirm("Envoyer cette annonce tout de suite ?") && send(e.currentTarget, { action: "envoyer", id: a.id }, "Annonce envoyée") }, "📤 Envoyer"),
          h("button", { class: "btn small ghost", onclick: (e) => confirm("Supprimer cette annonce ?") && send(e.currentTarget, { action: "supprimer", id: a.id }, "Annonce supprimée") }, "Supprimer"))))) : null,
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/annonces`).then(render).catch(() => card.remove());
  return card;
}

/** Carte « Réactions sur les images » : salons où le bot met des emojis sous chaque image. */
function autoreactCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/autoreact`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const chip = (e) => (e.image ? h("img", { class: "ar-emoji", src: e.image, alt: e.raw }) : h("span", { class: "ar-emoji-txt" }, e.raw));
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, "", "— Choisir un salon —");
    const emojis = h("input", { placeholder: "🔥 ❤️ 😂 (10 maximum)", maxlength: 500 });
    const addBtn = h("button", { class: "btn primary" }, "💾 Enregistrer");
    addBtn.addEventListener("click", () => {
      if (!channel.value) return toast("Choisis un salon", false);
      if (!emojis.value.trim()) return toast("Ajoute au moins un emoji", false);
      send(addBtn, { channelId: channel.value, emojis: emojis.value }, "Réactions enregistrées");
    });
    // Remplir le champ en reprenant les emojis d'un salon déjà réglé
    channel.addEventListener("change", () => {
      const cur = d.channels.find((c) => c.channelId === channel.value);
      if (cur) emojis.value = cur.emojis.map((e) => e.raw).join(" ");
    });
    const palette = d.serverEmojis.length
      ? h("details", { class: "mt8" }, h("summary", {}, `Emojis du serveur (${d.serverEmojis.length}) : clique pour ajouter`),
          h("div", { class: "ar-palette" }, d.serverEmojis.map((e) => h("button", { class: "ar-pick", title: `:${e.name}:`, onclick: () => { emojis.value = `${emojis.value.trim()} ${e.raw}`.trim(); } }, h("img", { src: e.image, alt: e.name })))))
      : null;
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🖼️ Réactions sur les images"),
        h("span", { class: `pill ${d.channels.length ? "ok" : ""}` }, d.channels.length ? `${d.channels.length} salon${d.channels.length > 1 ? "s" : ""}` : "Aucun salon")),
      h("p", { class: "muted" }, "Dans les salons choisis, chaque message qui contient une image (fichier, GIF ou lien d'image) reçoit directement tes emojis. Commande : /autoreact."),
      h("div", { class: "grid two" }, field("Salon", channel), field("Emojis", emojis)),
      palette,
      h("div", { class: "mt8" }, addBtn),
      d.channels.length ? h("div", { class: "rows mt14" }, d.channels.map((c) => h("div", { class: "row-item" },
        h("div", { class: "grow" }, h("div", { class: "bold" }, `# ${c.channelName}`), h("div", { class: "ar-list" }, c.emojis.map(chip))),
        h("button", { class: "btn small ghost", onclick: (e) => send(e.currentTarget, { action: "retirer", channelId: c.channelId }, "Retiré") }, "Retirer")))) : null,
      d.reactions ? h("p", { class: "muted small mt8" }, `${d.reactions} réaction${d.reactions > 1 ? "s" : ""} mise${d.reactions > 1 ? "s" : ""} depuis le démarrage.`) : null,
      d.lastError ? h("p", { class: "muted small" }, `⚠️ Dernier problème : ${d.lastError}`) : null,
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/autoreact`).then(render).catch(() => card.remove());
  return card;
}

/** Carte « Bienvenue vocale » : le bot vient dire le message enregistré à chaque arrivée en vocal. */
function voiceWelcomeCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/bienvenue-vocal`, body), msg).catch(() => null);
    if (r) render(r);
    return r;
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    const enabled = toggle(d.enabled, (e) => send(null, { enabled: e.target.checked }, e.target.checked ? "Bienvenue vocale activée" : "Bienvenue vocale désactivée"));
    const delay = h("input", { type: "number", min: 0, max: 1440, value: d.cooldownMin });
    const delayBtn = h("button", { class: "btn small" }, "Enregistrer");
    delayBtn.addEventListener("click", () => send(delayBtn, { cooldownMin: Number(delay.value) }, "Délai enregistré"));
    const testSel = h("select", {}, d.voiceChannels.map((c) => h("option", { value: c.id, selected: c.members > 0 && !d.voiceChannels.slice(0, d.voiceChannels.indexOf(c)).some((x) => x.members > 0) }, `🔊 ${c.name}${c.members ? ` (${c.members})` : ""}`)));
    const testBtn = h("button", { class: "btn primary" }, "▶️ Jouer maintenant");
    testBtn.addEventListener("click", () => send(testBtn, { action: "tester", channelId: testSel.value }, "Le bot arrive en vocal"));
    const ignored = new Set(d.ignored);
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🔊 Bienvenue vocale"),
        h("span", { class: `pill ${d.playing ? "brand" : d.enabled && d.ready ? "ok" : "off"}` }, d.playing ? "En train de parler" : !d.ready ? "Audio indisponible" : d.enabled ? "Activée" : "Désactivée")),
      h("p", { class: "muted" }, "Quand quelqu'un rejoint un salon vocal, le bot le rejoint, joue le message de bienvenue enregistré (tel quel), puis repart. S'il y a plusieurs arrivées, il les fait une par une."),
      h("div", { class: "row-item" }, h("div", { class: "grow" }, h("div", { class: "bold" }, "Activer"), h("div", { class: "muted small" }, "/bienvenuevocal activer ou desactiver")), enabled),
      h("div", { class: "grid two mt8" },
        field("Délai par membre (minutes)", h("div", { class: "vw-inline" }, delay, delayBtn), "Un même membre ne l'entend pas plus d'une fois dans ce délai. 0 = à chaque fois."),
        field("Tester dans un salon", h("div", { class: "vw-inline" }, testSel, testBtn))),
      d.voiceChannels.length ? h("details", { class: "mt8" }, h("summary", {}, `Salons ignorés (${ignored.size})`),
        h("div", { class: "rows" }, d.voiceChannels.map((c) => h("div", { class: "row-item" }, h("div", { class: "grow" }, `🔊 ${c.name}`),
          toggle(ignored.has(c.id), (e) => { e.target.checked ? ignored.add(c.id) : ignored.delete(c.id); send(null, { ignored: [...ignored] }, e.target.checked ? `${c.name} ignoré` : `${c.name} n'est plus ignoré`); }))))) : null,
      d.lastError ? h("p", { class: "muted small mt8" }, `⚠️ Dernier problème : ${d.lastError}`) : null,
      d.history.length ? h("p", { class: "muted small mt8" }, `Dernières lectures : ${d.history.map((x) => `🔊 ${x.channelName} (${fmtDate(x.at)})`).join(" · ")}`) : null,
    ].filter(Boolean));
  };
  api(`/api/guilds/${g.id}/bienvenue-vocal`).then(render).catch(() => card.remove());
  return card;
}

/** Carte « Compteur infini » : salon, nombre actuel, règles, classement. */
function countCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/compteur`).then(render).catch(() => card.remove());
  const send = async (btn, body, msg) => {
    const r = await act(btn, () => api(`/api/guilds/${g.id}/compteur`, body), msg).catch(() => null);
    if (r) render(r);
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, d.channelId, "— Salon du compteur —");
    const enabled = h("input", { type: "checkbox", checked: d.enabled });
    const twice = h("input", { type: "checkbox", checked: d.allowTwice });
    const saveBtn = h("button", { class: "btn primary" }, "💾 Enregistrer");
    saveBtn.addEventListener("click", () => {
      if (enabled.checked && !channel.value) return toast("Choisis un salon", false);
      send(saveBtn, { channelId: channel.value || null, enabled: enabled.checked, allowTwice: twice.checked }, "Compteur enregistré");
    });
    const num = h("input", { type: "number", min: 0, value: String(d.current) });
    const setBtn = h("button", { class: "btn" }, "Définir");
    setBtn.addEventListener("click", () => {
      if (!confirm(`Mettre le dernier nombre à ${num.value} ? Le prochain sera ${Number(num.value) + 1}.`)) return;
      send(setBtn, { current: Number(num.value) }, "Nombre changé");
    });
    const zeroBtn = h("button", { class: "btn danger" }, "🔄 Remettre à 0");
    zeroBtn.addEventListener("click", () => {
      if (!confirm("Remettre le compteur à 0 ? On recommencera à 1 (le bot l'annonce dans le salon).")) return;
      const withScores = confirm("Remettre aussi le classement à zéro ?\n(OK = oui, Annuler = garder le classement)");
      send(zeroBtn, { resetCount: true, withScores }, "Compteur remis à 0");
    });
    const medals = ["🥇", "🥈", "🥉"];
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, "🔢 Compteur infini"), h("span", { class: `pill ${d.enabled ? "ok" : ""}` }, d.enabled ? "Actif" : "Désactivé")),
      h("p", { class: "muted" }, "Les membres comptent 1, 2, 3… sans fin. Les messages qui ne sont pas des nombres et les mauvais nombres sont supprimés ; le bot dit à la personne qu'elle s'est trompée (message effacé après 5 s). Chaque bon nombre reçoit ✅. Le compte ne repart pas à zéro tout seul. Sur Discord : /compteur salon, /compteur classement, /resetinfini."),
      d.enabled && !d.canDelete ? h("p", { class: "warn-text small" }, "⚠️ Le bot n'a pas « Gérer les messages » dans ce salon : il ne peut pas supprimer les erreurs.") : null,
      h("div", { class: "grid three mb12" }, stat("🔢", "Dernier nombre", fr(d.current)), stat("➡️", "Prochain", fr(d.next)), stat("🏆", "Record", fr(d.record))),
      h("div", { class: "grid two" }, field("Salon", channel), h("div", {},
        h("label", { class: "check mt12" }, sw(enabled), h("span", {}, "Compteur actif")),
        h("label", { class: "check mt8" }, sw(twice), h("span", {}, "Autoriser à compter deux fois de suite")))),
      h("div", { class: "mt8" }, saveBtn),
      h("div", { class: "mt14" }, field("Changer le dernier nombre", h("div", { class: "row-inline" }, num, setBtn, zeroBtn), "Le prochain nombre attendu sera celui-ci + 1.")),
      d.leaderboard.length ? h("div", {}, h("div", { class: "card-head mt14" }, h("h3", { class: "m0" }, "🏆 Ceux qui ont le plus compté"),
        h("button", { class: "btn small ghost", onclick: (e) => confirm("Remettre le classement du compteur à zéro ?") && send(e.currentTarget, { resetScores: true }, "Classement remis à zéro") }, "Remettre à zéro")),
        h("div", { class: "rows" }, d.leaderboard.map((x, i) => h("div", { class: "row-item" },
          h("div", { class: "num" }, medals[i] ?? String(i + 1)), avatar(x.user.avatar, "avatar sm"),
          h("div", { class: "grow bold" }, x.user.name),
          h("div", { class: "muted small nowrap" }, `${plural(x.count, "nombre")}${x.errors ? ` · ${plural(x.errors, "erreur")}` : ""}`))))) : null,
    ].filter(Boolean));
  };
  load();
  const timer = setInterval(() => (card.isConnected ? !card.contains(document.activeElement) && load() : clearInterval(timer)), 15e3);
  return card;
}

/** Carte « Quiz » : lancer, parties en cours, questions (ajout / retrait), classement. */
function quizCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/quiz`).then(render).catch(() => card.remove());
  let filter = "";
  const render = (d) => {
    if (!d.available) return card.remove();
    const channel = channelSelect(g.channels, null, "— Salon du quiz —");
    const count = h("input", { type: "number", min: 1, max: 30, value: "5" });
    const time = h("input", { type: "number", min: 10, max: 120, value: "30" });
    const launch = h("button", { class: "btn primary" }, "🧠 Lancer le quiz");
    launch.addEventListener("click", async () => {
      if (!channel.value) return toast("Choisis un salon", false);
      const r = await act(launch, () => api(`/api/guilds/${g.id}/quiz/lancer`, { channelId: channel.value, count: Number(count.value), time: Number(time.value) }), "🧠 Quiz lancé !").catch(() => null);
      if (r) render(r);
    });
    // Ajout d'une question
    const q = h("input", { maxlength: 300, placeholder: "Ex. Quelle est la capitale de l'Italie ?" });
    const ans = h("input", { maxlength: 300, placeholder: "Ex. Rome (plusieurs : Rome | Roma)" });
    const wrong = [1, 2, 3].map((i) => h("input", { maxlength: 80, placeholder: `Mauvaise réponse ${i}` }));
    const add = h("button", { class: "btn" }, "➕ Ajouter la question");
    add.addEventListener("click", async () => {
      const r = await act(add, () => api(`/api/guilds/${g.id}/quiz/questions`, { question: q.value, answers: ans.value, wrong: wrong.map((w) => w.value.trim()).filter(Boolean) }), "Question ajoutée").catch(() => null);
      if (r) render(r);
    });
    const search = h("input", { type: "search", placeholder: "Chercher une question…", value: filter });
    const list = h("div", { class: "rows quiz-list" });
    const fill = () => {
      const f = search.value.trim().toLowerCase();
      filter = search.value;
      const qs = d.questions.filter((x) => !f || x.q.toLowerCase().includes(f) || x.a.join(" ").toLowerCase().includes(f));
      list.replaceChildren(...(qs.length ? qs.slice().reverse().map((x) => h("div", { class: "row-item" },
        h("div", { class: "num" }, String(x.id)),
        h("div", { class: "grow" }, h("div", { class: "bold" }, x.q),
          h("div", { class: "muted small" }, `✅ ${x.a.join(" / ")}`, x.wrong ? ` · ❌ ${x.wrong.join(" / ")}` : "", ` · ${x.wrong ? "QCM (boutons)" : "réponse libre"}`)),
        h("button", { class: "btn small danger", onclick: async (e) => {
          if (!confirm(`Retirer la question n°${x.id} ?`)) return;
          const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/quiz/questions`, { remove: x.id }), "Question retirée").catch(() => null);
          if (r) render(r);
        } }, "Retirer"))) : [h("p", { class: "muted m0" }, "Aucune question.")]));
    };
    search.addEventListener("input", fill);
    fill();
    const medals = ["🥇", "🥈", "🥉"];
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, `🧠 Quiz${d.games.length ? ` en cours (${d.games.length})` : ""}`),
        d.leaderboard.length ? h("button", { class: "btn small ghost", onclick: async (e) => {
          if (!confirm("Remettre le classement du quiz à zéro ?")) return;
          const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/quiz/scores/reset`, {}), "Classement remis à zéro").catch(() => null);
          if (r) render(r);
        } }, "Remettre le classement à zéro") : null),
      h("p", { class: "muted" }, "Le bot pose les questions une par une. Réponse libre : le premier qui écrit la bonne réponse gagne le point (accents et petites fautes tolérés, indice à mi-temps). QCM : boutons, un essai par personne. Sur Discord : /quiz lancer, /quiz ajouter, /quiz classement…"),
      d.games.length ? h("div", { class: "rows mb12" }, d.games.map((x) => h("div", { class: "row-item" },
        h("div", { class: "num" }, "🧠"),
        h("div", { class: "grow" }, h("div", { class: "bold" }, `#${x.channel ?? x.channelId} · question ${Math.min(x.index + 1, x.total)}/${x.total}`),
          h("div", { class: "muted small" }, `${x.question ?? "Préparation…"} · ${x.time} s par question · lancé par ${x.host}`)),
        h("button", { class: "btn small danger", onclick: async (e) => {
          const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/quiz/arreter`, { channelId: x.channelId }), "Quiz arrêté").catch(() => null);
          if (r) render(r);
        } }, "Arrêter")))) : null,
      h("div", { class: "grid three" }, field("Salon", channel), field("Questions", count), field("Secondes par question", time)),
      h("div", { class: "mt8" }, launch),
      d.leaderboard.length ? h("div", {}, h("h3", { class: "mt14" }, "🏆 Classement"),
        h("div", { class: "rows" }, d.leaderboard.map((s, i) => h("div", { class: "row-item" },
          h("div", { class: "num" }, medals[i] ?? String(i + 1)), avatar(s.user.avatar, "avatar sm"),
          h("div", { class: "grow bold" }, s.user.name),
          h("div", { class: "muted small nowrap" }, `${plural(s.points, "point")} · ${plural(s.games, "partie")}`))))) : null,
      h("h3", { class: "mt14" }, `❓ Questions (${d.questions.length})`),
      field("Question", q), field("Bonne réponse", ans),
      h("div", { class: "help mb8" }, "Remplis des mauvaises réponses pour un QCM avec boutons. Laisse-les vides pour une réponse libre à écrire dans le salon."),
      h("div", { class: "grid three" }, wrong.map((w) => w)),
      h("div", { class: "mt8 mb12" }, add),
      search, list].filter(Boolean));
  };
  load();
  const timer = setInterval(() => {
    if (!card.isConnected) return clearInterval(timer);
    if (!card.contains(document.activeElement)) load();
  }, 1e4);
  return card;
}

/** Fenêtre « Lancer un bingo » : salon, intervalle, nombre secret (ou au hasard), lot, options. */
function bingoDialog(g, onDone) {
  const channel = channelSelect(g.channels, null, "— Choisir un salon —");
  const min = h("input", { type: "number", min: 0, max: 999999999, value: "1" });
  const max = h("input", { type: "number", min: 1, max: 999999999, value: "100" });
  const number = h("input", { type: "number", min: 0, max: 999999999, placeholder: "Ton nombre secret" });
  const random = h("button", { class: "btn small", type: "button" }, "🎲 Au hasard");
  random.addEventListener("click", () => {
    const a = Number(min.value || 1), b = Number(max.value || 100);
    if (!(b > a)) return toast("Le maximum doit être plus grand que le minimum", false);
    number.value = String(a + Math.floor(Math.random() * (b - a + 1)));
    number.type = "password"; // pas lisible par quelqu'un qui regarde l'écran
    show.textContent = "👁️";
  });
  const show = h("button", { class: "btn small ghost", type: "button", title: "Afficher / cacher" }, "🙈");
  show.addEventListener("click", () => { number.type = number.type === "password" ? "number" : "password"; show.textContent = number.type === "password" ? "👁️" : "🙈"; });
  const prize = h("input", { maxlength: 200, placeholder: "Ex. Nitro 1 mois (facultatif)" });
  const hints = h("input", { type: "checkbox" });
  const slow = h("select", {}, [[0, "Pas de limite"], [2, "1 essai toutes les 2 s"], [5, "1 essai toutes les 5 s"], [10, "1 essai toutes les 10 s"], [30, "1 essai toutes les 30 s"], [60, "1 essai par minute"]].map(([v, l]) => h("option", { value: String(v) }, l)));
  const go = h("button", { class: "btn primary" }, "🎱 Lancer le bingo");
  const m = openModal("🎱 Lancer un bingo", h("div", {},
    h("p", { class: "muted" }, "Les membres écrivent des nombres dans le salon. Le premier qui écrit le bon nombre gagne, et un ticket s'ouvre avec lui et toi."),
    field("Salon", channel),
    h("div", { class: "grid two" }, field("Minimum", min), field("Maximum", max)),
    field("Nombre secret", h("div", { class: "row-inline" }, number, show, random), "Personne d'autre ne le voit. Tes propres messages ne comptent pas."),
    field("Lot", prize),
    h("div", { class: "grid two" },
      field("Mode lent", slow),
      h("label", { class: "check mt12" }, sw(hints), h("span", {}, "Indices ⬆️ / ⬇️ sur les mauvais nombres"))),
    h("div", { class: "mt12" }, go)));
  go.addEventListener("click", async () => {
    if (!channel.value) return toast("Choisis un salon", false);
    if (number.value === "") return toast("Indique le nombre secret (ou clique « Au hasard »)", false);
    const r = await act(go, () => api(`/api/guilds/${g.id}/bingo/lancer`, {
      channelId: channel.value, number: Number(number.value), min: Number(min.value), max: Number(max.value),
      prize: prize.value.trim() || null, hints: hints.checked, slowmode: Number(slow.value),
    }), "🎱 Bingo lancé !").catch(() => null);
    if (!r) return;
    m.close();
    onDone?.(r);
  });
}

/** Carte « Bingo » (onglet Giveaways & tickets) : parties en cours, lancer, arrêter. */
function bingoCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const load = () => api(`/api/guilds/${g.id}/bingo`).then(render).catch(() => card.remove());
  const render = (d) => {
    if (!d.available) return card.remove();
    card.replaceChildren(...[
      h("div", { class: "card-head" }, h("h2", {}, `🎱 Bingo${d.games.length ? ` en cours (${d.games.length})` : ""}`),
        h("button", { class: "btn small primary", onclick: () => bingoDialog(g, render) }, "➕ Lancer un bingo")),
      h("p", { class: "muted" }, "Le premier qui écrit le bon nombre dans le salon gagne. Un ticket s'ouvre alors avec lui et l'organisateur. Pendant la partie, l'anti-spam ignore le salon. Sur Discord : /bingo lancer, /bingo arreter, /bingo voir."),
      d.games.length
        ? h("div", { class: "rows" }, d.games.map((x) => {
            const secret = h("span", { class: "bold" }, "•••");
            const reveal = h("button", { class: "btn small ghost", type: "button", onclick: () => { const shown = secret.textContent !== "•••"; secret.textContent = shown ? "•••" : fr(x.number); reveal.textContent = shown ? "👁️ Voir" : "🙈 Cacher"; } }, "👁️ Voir");
            return h("div", { class: "row-item" },
              h("div", { class: "num" }, "🎱"),
              h("div", { class: "grow" },
                h("div", { class: "bold" }, `#${x.channel ?? x.channelId}`, x.prize ? ` · ${x.prize}` : ""),
                h("div", { class: "muted small" }, "Nombre secret : ", secret, ` · entre ${fr(x.min)} et ${fr(x.max)} · ${plural(x.guesses, "essai")} · lancé par ${x.host} le ${fmtDate(x.startedAt, true)}${x.hints ? " · indices ⬆️⬇️" : ""}`,
                  x.url ? [" · ", h("a", { href: x.url, target: "_blank", rel: "noopener" }, "voir")] : null)),
              reveal,
              h("button", { class: "btn small danger", onclick: async (e) => {
                if (!confirm(`Arrêter le bingo dans #${x.channel} ? Le nombre sera révélé.`)) return;
                const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/bingo`, { stop: x.channelId }), "Bingo arrêté").catch(() => null);
                if (r) render(r);
              } }, "Arrêter"));
          }))
        : h("p", { class: "muted m0" }, "Aucun bingo en cours."),
      d.history?.length
        ? h("div", {}, h("h3", { class: "mt14" }, `Dernières parties (${d.history.length})`),
           h("div", { class: "rows" }, d.history.map((x) => h("div", { class: "row-item" },
             x.winner ? avatar(x.winner.avatar, "avatar sm") : h("div", { class: "num" }, "🛑"),
             h("div", { class: "grow" },
               h("div", { class: "bold" }, x.winner ? `🏆 ${x.winner.name} a trouvé ${fr(x.number)}` : `Arrêté · le nombre était ${fr(x.number)}`, x.prize ? ` · ${x.prize}` : ""),
               h("div", { class: "muted small" },
                 [x.elapsedMs != null ? `en ${duration(x.elapsedMs)}` : null, plural(x.guesses, "essai"), `entre ${fr(x.min)} et ${fr(x.max)}`, x.channel ? `#${x.channel}` : null, `lancé par ${x.host}`, fmtDate(x.endedAt, true)].filter(Boolean).join(" · "),
                 x.url ? [" · ", h("a", { href: x.url, target: "_blank", rel: "noopener" }, "message gagnant")] : null)),
             x.ticket ? h("a", { class: `pill ${x.ticket.open ? "ok" : ""} nowrap`, href: x.ticket.url, target: "_blank", rel: "noopener", title: x.ticket.open ? "Ticket ouvert" : "Ticket fermé" }, x.ticket.open ? `🎫 ${x.ticket.name}` : "🎫 fermé") : null))))
        : null].filter(Boolean));
  };
  load();
  const timer = setInterval(() => (card.isConnected ? load() : clearInterval(timer)), 15e3);
  return card;
}

/** Fenêtre « Pluie de drops » : le lot + les salons où il tombe (cochés par défaut : les salons publics). */
async function rainDialog(g, onDone) {
  const d = await api(`/api/guilds/${g.id}/pluiedrop`).catch((e) => (toast(e.message, false), null));
  if (!d) return;
  if (!d.available) return toast("La pluie de drops n'est pas disponible sur ce bot", false);
  const lot = h("input", { placeholder: "Ex. Nitro 1 mois", maxlength: 200 });
  const boxes = new Map();
  const count = h("span", { class: "muted small" });
  const go = h("button", { class: "btn primary" }, "🌧️ Lancer la pluie");
  const refresh = () => {
    const n = [...boxes.values()].filter((b) => b.checked).length;
    count.textContent = `${plural(n, "salon")} coché${n > 1 ? "s" : ""}${n > d.max ? ` · ${d.max} au maximum` : ""}`;
    count.className = `small ${n > d.max || !n ? "warn-text" : "muted"}`;
    go.disabled = !n || n > d.max;
  };
  const groups = new Map();
  for (const c of d.channels) {
    const key = c.category || "Sans catégorie";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const list = h("div", { class: "rain-list" }, [...groups].map(([cat, chans]) => {
    const all = h("input", { type: "checkbox" });
    const syncAll = () => (all.checked = chans.every((c) => boxes.get(c.id).checked));
    all.addEventListener("change", () => { chans.forEach((c) => (boxes.get(c.id).checked = all.checked)); refresh(); });
    const rows = chans.map((c) => {
      const box = h("input", { type: "checkbox", checked: c.auto });
      box.addEventListener("change", () => { syncAll(); refresh(); });
      boxes.set(c.id, box);
      return h("label", { class: "rain-row" }, box, h("span", { class: "grow" }, `# ${c.name}`), c.public ? null : h("span", { class: "pill" }, "🔒 privé"));
    });
    syncAll();
    return h("div", { class: "rain-group" }, h("label", { class: "rain-cat" }, all, h("span", {}, cat)), rows);
  }));
  const setAll = (fn) => { for (const c of d.channels) boxes.get(c.id).checked = fn(c); list.querySelectorAll(".rain-cat input").forEach((x, i) => (x.checked = [...groups.values()][i].every((c) => boxes.get(c.id).checked))); refresh(); };
  const quick = h("div", { class: "actions" },
    h("button", { class: "btn small", type: "button", onclick: () => setAll((c) => c.auto) }, "Salons publics"),
    h("button", { class: "btn small", type: "button", onclick: () => setAll(() => true) }, "Tout cocher"),
    h("button", { class: "btn small", type: "button", onclick: () => setAll(() => false) }, "Tout décocher"));
  const m = openModal("🌧️ Pluie de drops", h("div", {},
    h("p", { class: "muted" }, "Le même lot tombe dans tous les salons cochés. Le premier qui clique, dans n'importe quel salon, gagne : tous les autres messages se ferment. Un seul gagnant. Sur Discord : .pluiedrop <lot>"),
    field("Lot à gagner", lot),
    h("div", { class: "card-head mt12" }, h("h3", { class: "m0" }, "Salons"), count),
    quick,
    d.channels.length ? list : h("p", { class: "muted" }, "Aucun salon où le bot peut écrire."),
    h("div", { class: "mt12" }, go)), { wide: true });
  refresh();
  go.addEventListener("click", async () => {
    if (!lot.value.trim()) return toast("Indique le lot à gagner", false), lot.focus();
    const channelIds = d.channels.filter((c) => boxes.get(c.id).checked).map((c) => c.id);
    const r = await act(go, () => api(`/api/guilds/${g.id}/pluiedrop`, { lot: lot.value.trim(), channelIds }), null).catch(() => null);
    if (!r) return;
    toast(`🌧️ Pluie lancée dans ${plural(r.sent, "salon")}${r.failed.length ? ` (échec : ${r.failed.join(", ")})` : ""}`);
    m.close();
    onDone?.();
  });
}

function openModal(title, content, { wide = false } = {}) {
  const close = () => {
    back.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e) => e.key === "Escape" && close();
  const box = h("div", { class: `modal ${wide ? "wide" : ""}`, role: "dialog", "aria-modal": "true" },
    h("div", { class: "card-head" }, h("h2", { class: "m0" }, title), h("button", { class: "btn ghost small", type: "button", onclick: close, "aria-label": "Fermer" }, "✕")),
    content);
  const back = h("div", { class: "modal-backdrop", onclick: (e) => e.target === back && close() }, box);
  document.addEventListener("keydown", onKey);
  document.body.append(back);
  box.querySelector("input, select, textarea")?.focus();
  return { close, box };
}

// Les définitions des commandes ne changent pas : on les garde en mémoire
let defsCache = null;
async function getDefs(g) {
  if (!defsCache) defsCache = await api(`/api/guilds/${g.id}/commands`);
  return defsCache;
}
function optionsOf(def, group, sub) {
  let opts = def.options || [];
  if (group) opts = opts.find((o) => o.type === OPT.GROUP && o.name === group)?.options || [];
  if (sub) opts = opts.find((o) => o.type === OPT.SUB && o.name === sub)?.options || [];
  return opts;
}
const defaultChannel = (g) => localStorage.getItem(lastChannelKey(g.id)) || g.channels[0]?.id || "";

/** Texte court d'un résultat de commande, pour une notification. */
function summary(r) {
  if (r.error) return `❌ ${r.error}`;
  const o = r.outputs[0];
  if (!o) return "✅ Fait";
  const raw = o.content || o.embeds[0]?.description || o.embeds[0]?.title || "✅ Fait";
  return raw.replace(/<@!?(\d+)>/g, (_, id) => `@${r.mentions?.[id] ?? "membre"}`).replace(/<#\d+>/g, "#salon").replace(/\*\*/g, "").split("\n")[0].slice(0, 160);
}
const looksLikeError = (r) => !!r.error || r.outputs.some((o) => (o.embeds[0]?.color === 15158332) || /^❌/.test(o.content || o.embeds[0]?.description || ""));

/**
 * Fenêtre qui lance une vraie commande du bot. Les champs sont créés à partir de la
 * définition de la commande ; `preset` remplit (et cache) certaines options, ex. le membre.
 */
async function commandDialog(g, { name, group = null, sub = null, preset = {}, title, desc, danger = false, confirmLabel, fixedChannel = null, onDone }) {
  const data = await getDefs(g);
  const def = data.definitions.find((d) => d.name === name);
  if (!def) return toast(`Commande /${name} introuvable`, false);
  const inputs = new Map();
  const fields = optionsOf(def, group, sub).filter((o) => !(o.name in preset)).map((o) => optionField(g, o, inputs));
  const channel = fixedChannel ? null : channelSelect(g.channels, defaultChannel(g), "— Choisir un salon —");
  const result = h("div", { class: "mt12" });
  const btn = h("button", { class: `btn ${danger ? "danger" : "primary"} block mt12`, type: "submit" }, confirmLabel || "Valider");
  const label = `/${name}${group ? ` ${group}` : ""}${sub ? ` ${sub}` : ""}`;
  const form = h(
    "form",
    {
      onsubmit: async (e) => {
        e.preventDefault();
        const options = { ...preset };
        for (const [n, get] of inputs) {
          const v = get();
          if (v !== null && v !== "" && v !== undefined) options[n] = v;
        }
        const channelId = fixedChannel || channel.value;
        if (channel?.value) localStorage.setItem(lastChannelKey(g.id), channel.value);
        result.replaceChildren(h("div", { class: "skeleton small-skel" }));
        try {
          const r = await act(btn, () => api(`/api/guilds/${g.id}/commands/run`, { name, group, sub, channelId, options }), null);
          result.replaceChildren(renderRun(g, r));
          if (!looksLikeError(r)) {
            toast(summary(r));
            onDone?.(r);
          }
        } catch (err) {
          result.replaceChildren(h("div", { class: "run-error" }, `❌ ${err.message}`));
        }
      },
    },
    desc ? h("p", { class: "muted mt0" }, desc) : null,
    h("div", { class: "help mb0" }, "Commande lancée : ", h("code", { class: "dinline" }, label)),
    h("div", { class: "mt12" }, fields),
    channel ? field("Salon où le bot répond (réponses publiques)", channel) : null,
    btn
  );
  openModal(title || label, h("div", {}, form, result));
}

/** Lance une commande sans fenêtre (petites actions), avec confirmation facultative. */
async function quickRun(g, { name, group = null, sub = null, options = {}, confirmText, channelId, onDone }) {
  if (confirmText && !confirm(confirmText)) return;
  try {
    const r = await api(`/api/guilds/${g.id}/commands/run`, { name, group, sub, channelId: channelId || defaultChannel(g), options });
    toast(summary(r), !looksLikeError(r));
    if (!looksLikeError(r)) onDone?.(r);
    return r;
  } catch (err) {
    toast(err.message, false);
  }
}

/* ======================================================================
 * Onglet « Membres » : recherche + fiche avec actions
 * ====================================================================== */
function tabMembers(g, reload, uid) {
  if (uid) return memberProfile(g, uid);
  const list = h("div", { class: "member-grid" }, h("div", { class: "skeleton" }));
  const search = h("input", { type: "search", placeholder: "Pseudo ou ID Discord…", autocomplete: "off" });
  const title = h("h2", { class: "m0" }, "🕒 Arrivés récemment");
  const card = (m) =>
    h("a", { class: "member-item", href: `#/serveurs/${g.id}/membres/${m.id}` }, avatar(m.avatar, "avatar sm"),
      h("div", {}, h("div", { class: "name" }, m.display || m.name, m.bot ? " 🤖" : ""), h("div", { class: "muted small" }, m.joinedAt ? `${m.name} · arrivé le ${fmtDate(m.joinedAt)}` : m.inGuild === false ? `${m.name} · pas sur le serveur` : m.name)),
      h("span", { class: "arrow" }, "→"));
  const showRecent = async () => {
    title.textContent = "🕒 Arrivés récemment";
    const recent = await api(`/api/guilds/${g.id}/members-recent`).catch(() => []);
    list.replaceChildren(...(recent.length ? recent.map(card) : [empty("👥", "Aucun membre en mémoire pour l'instant : utilise la recherche.")]));
  };
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    const q = search.value.trim();
    if (q.length < 2) return showRecent();
    timer = setTimeout(async () => {
      title.textContent = `🔍 Résultats pour « ${q} »`;
      const found = await api(`/api/guilds/${g.id}/members?q=${encodeURIComponent(q)}`).catch(() => []);
      list.replaceChildren(...(found.length ? found.map(card) : [empty("🔍", "Aucun membre trouvé.")]));
    }, 250);
  });
  showRecent();
  return [
    h("div", { class: "card" }, h("div", { class: "search" }, search), h("p", { class: "help mt8 mb0" }, "Tape au moins 2 lettres du pseudo, ou colle un ID Discord (même d'une personne qui n'est plus sur le serveur).")),
    h("div", { class: "card" }, h("div", { class: "card-head" }, title), list),
  ];
}

function memberProfile(g, uid) {
  const root = h("div", {}, h("div", { class: "skeleton" }));
  const load = async () => {
    let m;
    try {
      m = await api(`/api/guilds/${g.id}/members/${uid}`);
    } catch (e) {
      return root.replaceChildren(h("a", { class: "back", href: `#/serveurs/${g.id}/membres` }, "← Membres"), h("div", { class: "card mt12" }, empty("😕", e.message)));
    }
    const reload = () => load();
    const base = { membre: uid };
    const cmd = (opts) => commandDialog(g, { onDone: reload, ...opts });
    const badges = [
      m.bot && h("span", { class: "pill" }, "🤖 Bot"),
      m.isOwner && h("span", { class: "pill brand" }, "👑 Propriétaire"),
      m.whitelisted && h("span", { class: "pill" }, "🤍 Liste blanche"),
      m.timeoutUntil && h("span", { class: "pill warn" }, `🔇 Muet jusqu'au ${fmtDate(m.timeoutUntil, true)}`),
      m.banned && h("span", { class: "pill off" }, "🔨 Banni"),
      !m.inGuild && !m.banned && h("span", { class: "pill off" }, "Pas sur le serveur"),
      m.warns.length > 0 && h("span", { class: "pill warn" }, `⚠️ ${plural(m.warns.length, "avertissement")}`),
    ].filter(Boolean);

    const actions = h("div", { class: "actions" },
      m.inGuild && h("button", { class: "btn", onclick: () => cmd({ name: "warn", preset: base, title: `Avertir ${m.display}` }) }, "⚠️ Avertir"),
      m.inGuild && !m.timeoutUntil && h("button", { class: "btn", disabled: !m.can.mute, onclick: () => cmd({ name: "mute", preset: base, title: `Rendre muet ${m.display}`, desc: "Durée : 10m, 1h, 2j, 1h30m… (28 jours maximum)." }) }, "🔇 Mute"),
      m.timeoutUntil && h("button", { class: "btn", onclick: () => cmd({ name: "unmute", preset: base, title: `Rendre la parole à ${m.display}` }) }, "🔊 Unmute"),
      m.inGuild && h("button", { class: "btn danger", disabled: !m.can.kick, onclick: () => cmd({ name: "kick", preset: base, danger: true, confirmLabel: "Expulser", title: `Expulser ${m.display}` }) }, "👢 Expulser"),
      !m.banned && h("button", { class: "btn danger", disabled: m.inGuild && !m.can.ban, onclick: () => cmd({ name: "ban", preset: base, danger: true, confirmLabel: "Bannir", title: `Bannir ${m.display}` }) }, "🔨 Bannir"),
      m.banned && h("button", { class: "btn", onclick: () => cmd({ name: "unban", preset: { utilisateur: uid }, title: `Débannir ${m.display}` }) }, "🔓 Débannir"),
      !m.bot && h("a", { class: "btn", href: `#/messages/${uid}` }, "💬 Message privé")
    );
    const noPerm = m.inGuild && (!m.can.kick || !m.can.ban || !m.can.mute) && !m.isOwner
      ? h("p", { class: "help mt12 mb0" }, "Certaines actions sont grisées : le rôle du bot est en dessous de celui de ce membre.")
      : null;

    const xpPct = m.level.needed ? Math.round((m.level.current / m.level.needed) * 100) : 0;
    const money = (n) => `${fr(n)} ${m.economy.emoji}`;

    const rolesCard = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, `🎖️ Rôles (${m.roles.length})`),
        m.inGuild && h("button", { class: "btn small", onclick: () => cmd({ name: "rank", preset: base, title: `Donner un rôle à ${m.display}` }) }, "➕ Donner un rôle")),
      h("div", { class: "chips" },
        m.roles.length
          ? m.roles.map((r) => {
              const dot = h("span", { class: "role-dot" });
              if (r.color) dot.style.background = r.color;
              return h("span", { class: "chip" }, dot, r.name,
                m.inGuild && h("button", { title: "Retirer ce rôle", onclick: () => quickRun(g, { name: "derank", options: { membre: uid, role: r.id }, confirmText: `Retirer le rôle « ${r.name} » à ${m.display} ?`, onDone: reload }) }, "×"));
            })
          : h("span", { class: "muted" }, "Aucun rôle.")));

    const warnsCard = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, `⚠️ Avertissements (${m.warns.length})`),
        m.warns.length > 1 && h("button", { class: "btn small danger", onclick: () => quickRun(g, { name: "unwarn", options: { membre: uid }, confirmText: `Retirer les ${m.warns.length} avertissements de ${m.display} ?`, onDone: reload }) }, "Tout retirer")),
      m.warns.length
        ? h("div", { class: "rows" }, m.warns.map((w) => h("div", { class: "row-item" },
            h("div", { class: "num" }, `#${w.number}`),
            h("div", { class: "grow" }, h("div", {}, w.reason), h("div", { class: "muted small" }, `par ${w.mod} · ${fmtDate(w.at, true)}`)),
            h("button", { class: "btn small ghost", onclick: () => quickRun(g, { name: "unwarn", options: { membre: uid, numero: w.number }, confirmText: `Retirer l'avertissement n°${w.number} ?`, onDone: reload }) }, "Retirer"))))
        : h("p", { class: "muted m0" }, "Aucun avertissement. 👍"));

    const progressCard = h("div", { class: "card" },
      h("h2", {}, "📈 Niveau & 💰 argent"),
      h("div", { class: "level-line" }, h("strong", {}, `Niveau ${m.level.level}`), h("span", { class: "muted" }, m.level.rank ? ` · ${m.level.rank}ᵉ du serveur` : ""), h("span", { class: "muted right" }, `${fr(m.level.current)} / ${fr(m.level.needed)} XP`)),
      (() => { const bar = h("div", { class: "xp-fill" }); bar.style.width = `${xpPct}%`; return h("div", { class: "xp-bar", role: "progressbar", "aria-valuenow": xpPct, "aria-valuemin": 0, "aria-valuemax": 100 }, bar); })(),
      h("div", { class: "mini-stats mt12" },
        h("div", {}, h("div", { class: "muted small" }, "Porte-monnaie"), h("strong", {}, money(m.economy.wallet))),
        h("div", {}, h("div", { class: "muted small" }, "Banque"), h("strong", {}, money(m.economy.bank))),
        h("div", {}, h("div", { class: "muted small" }, "Messages"), h("strong", {}, fr(m.activity.messages))),
        h("div", {}, h("div", { class: "muted small" }, "En vocal"), h("strong", {}, fmtDuration(m.activity.voiceMs) || "0 min"))),
      m.inGuild && h("div", { class: "actions mt12" },
        h("button", { class: "btn small", onclick: () => cmd({ name: "eco", sub: "donner", preset: base, title: `Donner de l'argent à ${m.display}` }) }, "➕ Donner de l'argent"),
        h("button", { class: "btn small", onclick: () => cmd({ name: "eco", sub: "enlever", preset: base, title: `Retirer de l'argent à ${m.display}` }) }, "➖ Retirer de l'argent"),
        h("button", { class: "btn small", onclick: () => cmd({ name: "niveaux", sub: "xp", preset: base, title: `Modifier l'XP de ${m.display}`, desc: "« ajouter » ajoute (ou retire, avec un nombre négatif) de l'XP ; « niveau » fixe directement le niveau." }) }, "✏️ Modifier l'XP")));

    root.replaceChildren(
      h("a", { class: "back", href: `#/serveurs/${g.id}/membres` }, "← Membres"),
      h("div", { class: "card profile-head mt12" },
        avatar(m.avatar, "avatar lg"),
        h("div", { class: "grow" },
          h("h2", { class: "m0" }, m.display),
          h("div", { class: "muted" }, `${m.name} · ID ${m.id}`),
          h("div", { class: "meta mt8" }, badges),
          h("div", { class: "muted small mt8" }, `Compte créé le ${fmtDate(m.createdAt)}${m.joinedAt ? ` · arrivé sur le serveur le ${fmtDate(m.joinedAt)}` : ""}`),
          m.banned?.reason ? h("div", { class: "muted small" }, `Raison du ban : ${m.banned.reason}`) : null),
        h("div", { class: "profile-actions" }, actions, noPerm)),
      h("div", { class: "grid two mt14" }, progressCard, warnsCard),
      h("div", { class: "mt14" }, rolesCard)
    );
  };
  load();
  return root;
}

/* ======================================================================
 * Onglet « Modération » : sanctions automatiques, avertis, bannis, outils
 * ====================================================================== */
function tabModeration(g) {
  const root = h("div", {}, h("div", { class: "skeleton" }));
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/moderation`).catch((e) => ({ error: e.message }));
    if (d.error) return root.replaceChildren(h("div", { class: "card" }, empty("😕", d.error)));
    const reload = () => load();
    const tools = h("div", { class: "card" },
      h("h2", {}, "🧰 Outils rapides"),
      h("div", { class: "actions" },
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "clear", title: "Supprimer des messages", desc: "Les messages sont supprimés dans le salon choisi en bas." }) }, "🧹 Supprimer des messages"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "lock", title: "Verrouiller un salon" }) }, "🔒 Verrouiller un salon"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "unlock", title: "Déverrouiller un salon" }) }, "🔓 Déverrouiller un salon"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "lockauto", sub: "activer", title: "Verrouillage automatique", desc: "Le salon se verrouille dès que ce membre (ou quelqu'un avec ce rôle) y écrit. Les messages des autres envoyés juste après sont supprimés : son message reste le dernier. Choisis le salon dans l'option « salon » (sinon celui du bas)." }) }, "🎯 Lock auto"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "lockauto", sub: "liste", title: "Verrouillages automatiques en attente" }) }, "📋 Lock auto en attente"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "roleall", title: "Donner un rôle à tout le monde" }) }, "👥 Rôle pour tous"),
        h("button", { class: "btn", onclick: () => commandDialog(g, { name: "renew", preset: { confirmer: true }, danger: true, confirmLabel: "♻️ Recréer le salon", title: "Recréer un salon à l'identique", desc: "Le salon est supprimé puis recréé avec le même nom, la même catégorie et les mêmes permissions. Tous ses messages sont perdus. Choisis le salon dans l'option « salon » (sinon c'est celui du bas)." }) }, "♻️ Recréer un salon")));

    const hiddenCard = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
    const renderHidden = (list) => hiddenCard.replaceChildren(
      h("div", { class: "card-head" }, h("h2", {}, `🙈 Salons cachés (${list.length})`),
        h("button", { class: "btn small primary nowrap", onclick: () => commandDialog(g, { name: "hide", title: "Cacher un salon", desc: "Le salon passe en privé : @everyone ne le voit plus. Tu peux laisser un rôle y accéder (ex. @Staff).", onDone: reload }) }, "🙈 Cacher un salon")),
      h("p", { class: "muted" }, "Un salon caché n'est plus visible par @everyone. Les rôles qui y ont un accès précis et les administrateurs le voient encore. Sur Discord : /hide et /unhide."),
      list.length
        ? h("div", { class: "rows" }, list.map((c) => h("div", { class: "row-item" },
            h("div", { class: "num" }, c.type === 2 || c.type === 13 ? "🔊" : "#"),
            h("div", { class: "grow" }, h("div", { class: "bold" }, c.name), c.category ? h("div", { class: "muted small" }, c.category) : null),
            h("button", { class: "btn small", onclick: async (e) => {
              const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/hidden`, { channelId: c.id, hidden: false }), `👀 #${c.name} est de nouveau visible`).catch(() => null);
              if (r) renderHidden(r.hidden);
            } }, "👀 Rendre visible"))))
        : h("p", { class: "muted m0" }, "Aucun salon caché."));
    api(`/api/guilds/${g.id}/hidden`).then((r) => (r.available ? renderHidden(r.hidden) : hiddenCard.remove())).catch(() => hiddenCard.remove());

    const sanctions = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "⚖️ Sanctions automatiques"), d.sanctionsAreDefault ? h("span", { class: "pill" }, "Par défaut") : null),
      h("p", { class: "muted" }, "Quand un membre atteint ce nombre d'avertissements, le bot applique la sanction."),
      d.sanctions.length
        ? h("div", { class: "rows" }, d.sanctions.map((s) => h("div", { class: "row-item" },
            h("div", { class: "num" }, s.count),
            h("div", { class: "grow" }, `avertissement${s.count > 1 ? "s" : ""} → `, h("strong", {}, `${ACTION_LABEL[s.action] || s.action}${s.duration ? ` ${fmtDuration(s.duration)}` : ""}`)),
            h("button", { class: "btn small ghost", onclick: () => quickRun(g, { name: "sanctions", sub: "retirer", options: { avertissements: s.count }, confirmText: `Supprimer le palier à ${s.count} avertissements ?`, onDone: reload }) }, "Supprimer"))))
        : h("p", { class: "muted" }, "Aucune sanction automatique."),
      h("div", { class: "actions mt12" },
        h("button", { class: "btn primary small", onclick: () => commandDialog(g, { name: "sanctions", sub: "definir", title: "Ajouter ou modifier un palier", desc: "Pour un mute, indique la durée : 10m, 1h, 1j…", onDone: reload }) }, "➕ Ajouter un palier"),
        !d.sanctionsAreDefault && h("button", { class: "btn small", onclick: () => quickRun(g, { name: "sanctions", sub: "defaut", confirmText: "Revenir aux paliers par défaut (3 → mute 1h, 5 → kick, 7 → ban) ?", onDone: reload }) }, "↺ Paliers par défaut")));

    const warned = h("div", { class: "card" },
      h("h2", {}, `⚠️ Membres avertis (${d.warned.length})`),
      d.warned.length
        ? h("div", { class: "rows" }, d.warned.map((w) => h("a", { class: "row-item link", href: `#/serveurs/${g.id}/membres/${w.id}` },
            avatar(w.user?.avatar, "avatar sm"),
            h("div", { class: "grow" }, h("div", { class: "bold" }, w.user?.name ?? w.id), h("div", { class: "muted small" }, `Dernier : ${w.lastReason} · ${fmtDate(w.last)}`)),
            h("span", { class: "pill warn" }, `${w.count}`))))
        : h("p", { class: "muted m0" }, "Personne n'a d'avertissement. 🎉"));

    const bans = h("div", { class: "card" },
      h("h2", {}, d.bans ? `🔨 Bannis (${d.bans.length})` : "🔨 Bannis"),
      d.bans === null
        ? h("p", { class: "muted m0" }, "Le bot n'a pas la permission de voir les bannissements.")
        : d.bans.length
          ? h("div", { class: "rows scroll" }, d.bans.map((b) => h("div", { class: "row-item" },
              avatar(b.avatar, "avatar sm"),
              h("div", { class: "grow" }, h("a", { class: "bold", href: `#/serveurs/${g.id}/membres/${b.id}` }, b.name), h("div", { class: "muted small" }, b.reason || "Sans raison")),
              h("button", { class: "btn small", onclick: () => commandDialog(g, { name: "unban", preset: { utilisateur: b.id }, title: `Débannir ${b.name}`, onDone: reload }) }, "Débannir"))))
          : h("p", { class: "muted m0" }, "Personne n'est banni."));

    root.replaceChildren(tools, h("div", { class: "mt14" }, tempmuteCard(g)), h("div", { class: "grid two mt14" }, sanctions, warned), h("div", { class: "mt14" }, hiddenCard), h("div", { class: "mt14" }, bans));
  };
  load();
  return root;
}

/* ======================================================================
 * Niveaux & économie : récompenses, boutique, classements
 * ====================================================================== */
function progressionCards(g) {
  const root = h("div", { class: "mt14" }, h("div", { class: "skeleton" }));
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/progression`).catch((e) => ({ error: e.message }));
    if (d.error) return root.replaceChildren(h("div", { class: "card" }, empty("😕", d.error)));
    const reload = () => load();
    const roleChip = (r) => {
      const dot = h("span", { class: "role-dot" });
      if (r.color) dot.style.background = r.color;
      return h("span", { class: "role-name" }, dot, r.name);
    };
    const rewards = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "🎁 Récompenses de niveau"),
        h("button", { class: "btn small primary", onclick: () => commandDialog(g, { name: "niveaux", sub: "recompense", title: "Ajouter une récompense", desc: "Le membre reçoit ce rôle en atteignant le niveau.", onDone: reload }) }, "➕ Ajouter")),
      d.rewards.length
        ? h("div", { class: "rows" }, d.rewards.map((r) => h("div", { class: "row-item" },
            h("div", { class: "num" }, `Niv. ${r.level}`), h("div", { class: "grow" }, roleChip(r.role)),
            h("button", { class: "btn small ghost", onclick: () => quickRun(g, { name: "niveaux", sub: "recompense", options: { niveau: r.level }, confirmText: `Supprimer la récompense du niveau ${r.level} ?`, onDone: reload }) }, "Supprimer"))))
        : h("p", { class: "muted m0" }, "Aucune récompense."));
    const shop = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, "🛒 Boutique"),
        h("button", { class: "btn small primary", onclick: () => commandDialog(g, { name: "boutique", sub: "ajouter", title: "Mettre un rôle en vente", onDone: reload }) }, "➕ Ajouter")),
      d.shop.length
        ? h("div", { class: "rows" }, d.shop.map((it) => h("div", { class: "row-item" },
            h("div", { class: "num" }, `#${it.article}`),
            h("div", { class: "grow" }, roleChip(it.role), h("div", { class: "muted small" }, `${fr(it.price)} ${d.currency.emoji} ${d.currency.name}${it.description ? ` · ${it.description}` : ""}`)),
            h("button", { class: "btn small ghost", onclick: () => quickRun(g, { name: "boutique", sub: "enlever", options: { article: it.article }, confirmText: `Retirer l'article n°${it.article} de la boutique ?`, onDone: reload }) }, "Retirer"))))
        : h("p", { class: "muted m0" }, "La boutique est vide."));
    const top = (title, list, value) => h("div", { class: "card" }, h("h2", {}, title),
      list.length
        ? h("ol", { class: "top-list" }, list.map((x) => h("li", {}, avatar(x.user?.avatar, "avatar tiny"),
            h("a", { href: `#/serveurs/${g.id}/membres/${x.user?.id}` }, x.user?.name ?? "?"), h("span", { class: "muted right" }, value(x)))))
        : h("p", { class: "muted m0" }, "Pas encore de données."));
    root.replaceChildren(
      h("div", { class: "grid two" }, rewards, shop),
      h("div", { class: "grid two mt14" },
        top("🏆 Top niveaux", d.topLevels, (x) => `niv. ${x.level} · ${fr(x.xp)} XP`),
        top("💰 Top richesse", d.topMoney, (x) => `${fr(x.total)} ${d.currency.emoji}`)));
  };
  load();
  return root;
}

/* ======================================================================
 * Onglet « Giveaways & tickets »
 * ====================================================================== */
/** Fenêtre « Check » : les gagnants sont-ils en vocal (public), depuis quand, avec /Akira dans le statut ? */
function giveawayCheckDialog(g, x) {
  const body = h("div", {}, h("div", { class: "skeleton small-skel" }));
  const dur = (ms) => {
    const m = Math.floor(ms / 6e4);
    if (m < 1) return "moins d'une minute";
    return [Math.floor(m / 1440) && `${Math.floor(m / 1440)} j`, Math.floor((m % 1440) / 60) && `${Math.floor((m % 1440) / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(" ");
  };
  const yesNo = (ok, yes, no) => h("span", { class: `pill ${ok ? "ok nodot" : "off"}` }, ok ? yes : no);
  const load = () => api(`/api/guilds/${g.id}/giveaway-check`, { userIds: x.winnerIds }).then((d) => {
    body.replaceChildren(h("div", { class: "rows" }, d.results.map((r) => h("div", { class: "row-item check-row" },
      avatar(r.user.avatar, "avatar sm"),
      h("div", { class: "grow" },
        h("div", { class: "bold" }, r.present ? r.name : r.user.name),
        !r.present ? h("div", { class: "warn-text small" }, "N'est plus sur le serveur.") :
        h("div", { class: "check-pills" },
          r.inVoice
            ? yesNo(true, `🎙️ En vocal : #${r.channelName} depuis ${r.durationMs != null ? dur(r.durationMs) : "?"}${r.sinceApprox ? " (au moins)" : ""}`, "")
            : yesNo(false, "", "🎙️ Pas en vocal"),
          r.inVoice ? yesNo(r.publicVoice, "🌍 Vocal public", "🔒 Vocal privé") : null,
          yesNo(r.akira, "🏷️ /Akira dans le statut", "🏷️ Pas de /Akira"),
          r.muted ? h("span", { class: "pill" }, "🔇 Micro coupé") : null),
        r.present && r.customStatus ? h("div", { class: "muted small mt8" }, `Statut : « ${r.customStatus} »`) : null)))));
  }).catch((e) => body.replaceChildren(h("p", { class: "warn-text" }, e.message)));
  load();
  const refresh = h("button", { class: "btn mt14" }, "🔄 Actualiser");
  refresh.addEventListener("click", load);
  openModal(`🔎 Check : ${x.prize}`, h("div", {}, h("p", { class: "muted small" }, "Pour chaque gagnant : en vocal (et depuis quand), vocal public ou privé, et « /Akira » dans le statut."), body, refresh), { wide: true });
}

function tabCommunity(g) {
  const root = h("div", {}, h("div", { class: "skeleton" }));
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/community`).catch((e) => ({ error: e.message }));
    if (d.error) return root.replaceChildren(h("div", { class: "card" }, empty("😕", d.error)));
    const reload = () => load();
    const active = d.giveaways.filter((x) => !x.ended);
    const ended = d.giveaways.filter((x) => x.ended);
    const gwRow = (x) => h("div", { class: "row-item" },
      h("div", { class: "num" }, "🎉"),
      h("div", { class: "grow" },
        h("div", { class: "bold" }, x.prize),
        h("div", { class: "muted small" },
          x.ended ? `Terminé le ${fmtDate(x.endsAt, true)} · ${x.entrants} participant(s) · ${x.winners.length ? `🏆 ${x.winners.join(", ")}` : "aucun gagnant"}`
            : `Fin le ${fmtDate(x.endsAt, true)} · ${x.entrants} participant(s) · ${x.winnersCount} gagnant(s)`,
          x.channel ? ` · #${x.channel} · ` : " · ", h("a", { href: x.url, target: "_blank", rel: "noopener" }, "voir"))),
      x.ended
        ? h("div", { class: "row-inline" },
          x.winnerIds?.length ? h("button", { class: "btn small", onclick: () => giveawayCheckDialog(g, x) }, "🔎 Check") : null,
          h("button", { class: "btn small", onclick: async (e) => {
            const n = prompt(`Relancer le tirage de « ${x.prize} » : combien de nouveaux gagnants ?`, "1");
            if (n === null) return;
            const count = Number(n);
            if (!Number.isInteger(count) || count < 1 || count > 50) return toast("Nombre invalide (1 à 50)", false);
            const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/giveaways/${x.messageId}/reroll`, { count }), "Nouveau tirage fait").catch(() => null);
            if (r) { toast(`🏆 ${r.winners.map((w) => w.name).join(", ")}`); reload(); }
          } }, "🔁 Relancer le tirage"))
        : h("button", { class: "btn small", onclick: () => quickRun(g, { name: "giveaway", sub: "terminer", options: { message_id: x.messageId }, confirmText: `Terminer maintenant le giveaway « ${x.prize} » et tirer les gagnants ?`, onDone: reload }) }, "⏹ Terminer"));
    // Qui peut lancer des giveaways (rôle uhq par défaut)
    const gwRoleBox = h("div", { class: "gw-role" });
    const renderGwRole = (r) => {
      if (!r.available) return gwRoleBox.remove();
      const sel = h("select", {}, h("option", { value: "" }, `Automatique (rôle « ${r.defaultName} »)`), g.roles.filter((x) => !x.managed).map((x) => h("option", { value: x.id, selected: r.custom && x.id === r.roleId }, `@${x.name}`)));
      sel.addEventListener("change", async () => {
        const res = await act(null, () => api(`/api/guilds/${g.id}/giveaway-role`, { roleId: sel.value }), "Enregistré ✅").catch(() => null);
        if (res) renderGwRole(res);
      });
      gwRoleBox.replaceChildren(
        h("span", {}, "🔒 Qui peut lancer un giveaway : ",
          r.roleName ? h("strong", {}, `@${r.roleName}`) : h("span", { class: "warn-text" }, `aucun rôle « ${r.defaultName} » trouvé → personne ne peut lancer`),
          h("span", { class: "muted small" }, " uniquement (même pas les admins sans ce rôle ; le propriétaire peut toujours)")),
        sel);
    };
    api(`/api/guilds/${g.id}/giveaway-role`).then(renderGwRole).catch(() => gwRoleBox.remove());
    const giveaways = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, `🎉 Giveaways en cours (${active.length})`),
        h("button", { class: "btn small primary", onclick: () => commandDialog(g, { name: "giveaway", sub: "lancer", title: "Lancer un giveaway", desc: "Durée : 30m, 2h, 3j… Le giveaway est posté dans le salon de l'option « salon » (ou celui du bas).", onDone: reload }) }, "➕ Lancer un giveaway")),
      gwRoleBox,
      active.length ? h("div", { class: "rows" }, active.map(gwRow)) : h("p", { class: "muted m0" }, "Aucun giveaway en cours."),
      ended.length ? h("details", { class: "mt12" }, h("summary", {}, `Terminés (${ended.length})`), h("div", { class: "rows mt8" }, ended.map(gwRow))) : null);

    const tickets = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h2", {}, `🎫 Tickets ouverts (${d.tickets.length})`),
        h("div", { class: "actions" },
          h("button", { class: "btn small", onclick: () => commandDialog(g, { name: "ticket", sub: "config", title: "Configurer les tickets", desc: "Rôle du staff et catégorie où les tickets sont créés." }) }, "⚙️ Configurer"),
          h("button", { class: "btn small", onclick: () => commandDialog(g, { name: "ticket", sub: "panneau", title: "Poster le panneau de tickets", desc: "Le message avec le bouton « Ouvrir un ticket »." }) }, "📌 Poster le panneau"))),
      d.tickets.length
        ? h("div", { class: "rows" }, d.tickets.map((t) => h("div", { class: "row-item" },
            h("div", { class: "num" }, `n°${t.number}`),
            h("div", { class: "grow" },
              h("div", {}, h("strong", {}, t.owner), t.reason ? ` — ${t.reason.slice(0, 120)}` : ""),
              h("div", { class: "muted small" }, `Ouvert le ${fmtDate(t.openedAt, true)} · `, t.claimedBy ? `pris par ${t.claimedBy}` : h("span", { class: "warn-text" }, "non pris en charge"), " · ", h("a", { href: t.url, target: "_blank", rel: "noopener" }, `#${t.channel}`))),
            h("button", { class: "btn small danger", onclick: () => commandDialog(g, { name: "ticket", sub: "fermer", fixedChannel: t.channelId, danger: true, confirmLabel: "Fermer le ticket", title: `Fermer le ticket n°${t.number}`, onDone: reload }) }, "Fermer"))))
        : h("p", { class: "muted m0" }, "Aucun ticket ouvert."));
    const dropsCard = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
    api(`/api/guilds/${g.id}/drops`).then((dd) => {
      if (!dd.available) return dropsCard.remove();
      const open = dd.drops.filter((x) => !x.winner);
      dropsCard.replaceChildren(
        h("div", { class: "card-head" }, h("h2", {}, `🎁 Drops${open.length ? ` en cours (${open.length})` : ""}`),
          h("div", { class: "actions" },
            h("button", { class: "btn small", onclick: () => rainDialog(g, reload) }, "🌧️ Pluie de drops"),
            h("button", { class: "btn small primary", onclick: () => commandDialog(g, { name: "drop", title: "Lancer un drop", desc: "Le premier qui clique sur « Récupérer » gagne le lot. Un seul gagnant. Sur Discord, tu peux aussi écrire : .drop <lot>", confirmLabel: "Lancer le drop", onDone: reload }) }, "➕ Lancer un drop"))),
        dd.drops.length
          ? h("div", { class: "rows" }, dd.drops.map((x) => h("div", { class: "row-item" },
              h("div", { class: "num" }, x.rain ? "🌧️" : "🎁"),
              h("div", { class: "grow" },
                h("div", { class: "bold" }, x.prize, x.rain ? h("span", { class: "pill ml8" }, `Pluie · ${plural(x.rain, "salon")}`) : null),
                h("div", { class: "muted small" },
                  x.winner ? `🏆 ${x.winner} · récupéré en ${((x.claimedAt - x.createdAt) / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s` : h("span", { class: "warn-text" }, "En attente du premier clic…"),
                  ` · lancé par ${x.host} le ${fmtDate(x.createdAt, true)}${x.channel ? ` · ${x.rain && x.winner ? "gagné dans " : ""}#${x.channel}` : ""} · `,
                  h("a", { href: x.url, target: "_blank", rel: "noopener" }, "voir"))),
              x.winner ? null : h("button", { class: "btn small ghost", onclick: async (e) => {
                if (!confirm(x.rain ? `Annuler la pluie « ${x.prize} » ? Le drop est supprimé des ${x.rain} salons.` : `Annuler le drop « ${x.prize} » ?`)) return;
                const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/drops/annuler`, { messageId: x.messageId }), x.rain ? "Pluie annulée" : "Drop annulé").catch(() => null);
                if (r) reload();
              } }, "Annuler"))))
          : h("p", { class: "muted m0" }, "Aucun drop pour l'instant. Sur Discord : ", h("code", { class: "dinline" }, ".drop Nitro 1 mois")));
    }).catch(() => dropsCard.remove());
    const avisCard = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
    api(`/api/guilds/${g.id}/avis`).then((a) => {
      if (!a.available) return avisCard.remove();
      const logName = a.logChannel ? g.allChannels?.find((c) => c.id === a.logChannel)?.name ?? a.logChannel : null;
      const max = Math.max(1, ...a.distribution);
      avisCard.replaceChildren(
        h("div", { class: "card-head" }, h("h2", {}, "⭐ Avis des tickets"),
          h("label", { class: "inline-toggle" }, h("span", { class: "muted small" }, "Demander l'avis en MP"),
            toggle(a.enabled, async (e) => {
              const on = e.target.checked;
              await act(null, () => api(`/api/guilds/${g.id}/avis`, { enabled: on }), on ? "Avis activés ✅" : "Avis désactivés").catch(() => (e.target.checked = !on));
            }))),
        h("p", { class: "muted" }, "Quand un ticket est fermé, le bot envoie en MP à toutes les personnes du ticket un message pour le noter de 1 à 5 étoiles, avec un commentaire facultatif."),
        logName
          ? h("p", { class: "small" }, "📜 Les avis arrivent dans ", h("strong", {}, `#${logName}`), " (réglable dans l'onglet Logs).")
          : h("p", { class: "small warn-text" }, "⚠️ Aucun salon de logs « ⭐ Avis tickets » : choisis-le dans l'onglet 📜 Logs (sinon les avis vont seulement dans les logs généraux)."),
        a.count
          ? h("div", { class: "avis-stats" },
              h("div", { class: "avis-avg" }, h("div", { class: "big" }, String(a.average).replace(".", ",")), h("div", { class: "stars" }, "★".repeat(Math.round(a.average)) + "☆".repeat(5 - Math.round(a.average))), h("div", { class: "muted small" }, `${a.count} avis · ${a.requests} demande(s)`)),
              h("div", { class: "avis-bars" }, [5, 4, 3, 2, 1].map((n) => {
                const fill = h("span", { class: "fill" });
                fill.style.width = `${(a.distribution[n - 1] / max) * 100}%`;
                return h("div", { class: "avis-bar" }, h("span", { class: "lbl" }, `${n} ★`), h("span", { class: "track" }, fill), h("span", { class: "muted small cnt" }, String(a.distribution[n - 1])));
              })))
          : h("p", { class: "muted m0" }, a.requests ? `${a.requests} demande(s) d'avis envoyée(s), aucune réponse pour l'instant.` : "Aucun avis pour l'instant. Ils arriveront après la fermeture des prochains tickets."),
        a.reviews.length
          ? h("div", { class: "rows mt12" }, a.reviews.slice(0, 30).map((r) => h("div", { class: "row-item avis-row" },
              avatar(r.user?.avatar, "avatar sm"),
              h("div", { class: "grow" },
                h("div", {}, h("span", { class: "bold" }, r.user?.name ?? r.userId), " ", h("span", { class: `stars s${r.stars}` }, "★".repeat(r.stars) + "☆".repeat(5 - r.stars))),
                r.comment ? h("div", { class: "avis-comment" }, r.comment) : h("div", { class: "muted small" }, "Pas de commentaire"),
                h("div", { class: "muted small" }, `Ticket n°${r.number} · #${r.channelName}${r.claimedByName ? ` · pris par ${r.claimedByName}` : ""} · ${fmtDate(r.at, true)}`)))))
          : null);
    }).catch(() => avisCard.remove());
    const soutienCard = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
    const renderSoutien = (s) => {
      if (!s.available) return soutienCard.remove();
      const roleSel = h("select", {}, h("option", { value: "" }, "Automatique (rôle « Soutien »)"), g.roles.filter((r) => !r.managed).map((r) => h("option", { value: r.id, selected: r.id === s.roleId }, `@${r.name}`)));
      const texts = h("input", { value: s.texts.join(", "), maxlength: 300, placeholder: "/akira" });
      const problems = [];
      if (!s.presenceIntent) problems.push(h("p", { class: "small warn-text" }, "⚠️ « PRESENCE INTENT » n'est pas activé : le bot ne voit pas les statuts. Portail Discord → ton application → Bot → Privileged Gateway Intents → active PRESENCE INTENT, enregistre, puis redémarre le bot (bouton Mettre hors ligne puis en ligne)."));
      if (!s.roleId) problems.push(h("p", { class: "small warn-text" }, "⚠️ Aucun rôle trouvé : crée un rôle « Soutien » sur Discord ou choisis-en un ci-dessous."));
      else if (s.roleEditable === false) problems.push(h("p", { class: "small warn-text" }, `⚠️ Le bot ne peut pas donner @${s.roleName} : place le rôle du bot au-dessus dans Paramètres du serveur → Rôles.`));
      soutienCard.replaceChildren(
        h("div", { class: "card-head" }, h("h2", {}, "💜 Rôle soutien"),
          h("label", { class: "inline-toggle" }, h("span", { class: "muted small" }, "Activé"),
            toggle(s.enabled, async (e) => {
              const on = e.target.checked;
              const r = await act(null, () => api(`/api/guilds/${g.id}/soutien`, { enabled: on }), on ? "Rôle soutien activé ✅" : "Rôle soutien désactivé").catch(() => null);
              if (r) renderSoutien({ available: true, ...r }); else e.target.checked = !on;
            }))),
        h("p", { class: "muted" }, "Les membres qui mettent ce texte dans leur statut Discord reçoivent le rôle. S'ils l'enlèvent, le rôle est retiré. Les majuscules ne comptent pas (/akira = /Akira). Un membre hors ligne garde son rôle jusqu'à son retour."),
        ...problems,
        h("div", { class: "grid two" }, field("Rôle à donner", roleSel), field("Texte dans le statut", texts, "Plusieurs textes possibles, séparés par des virgules.")),
        h("div", { class: "actions mt12" },
          h("button", { class: "btn primary", onclick: async (e) => {
            const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/soutien`, { roleId: roleSel.value, texts: texts.value }), "Enregistré ✅").catch(() => null);
            if (r) renderSoutien({ available: true, ...r });
          } }, "💾 Enregistrer"),
          h("button", { class: "btn", onclick: async (e) => {
            const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/soutien/verifier`, {}), null).catch(() => null);
            if (r) { toast(`✅ ${r.checked} membre(s) en ligne vérifié(s) : ${r.added} rôle(s) donné(s), ${r.removed} retiré(s)`); renderSoutien({ available: true, ...r }); }
          } }, "🔄 Vérifier maintenant")),
        h("h3", { class: "mt14" }, `Soutiens (${s.supporters.length})`),
        s.supporters.length
          ? h("div", { class: "chips" }, s.supporters.map((m) => h("a", { class: "chip", href: `#/serveurs/${g.id}/membres/${m.id}` }, avatar(m.avatar, "avatar tiny"), m.name)))
          : h("p", { class: "muted m0" }, "Personne pour l'instant."));
    };
    api(`/api/guilds/${g.id}/soutien`).then(renderSoutien).catch(() => soutienCard.remove());
    root.replaceChildren(giveaways, h("div", { class: "mt14" }, dropsCard), h("div", { class: "mt14" }, bingoCard(g)), h("div", { class: "mt14" }, quizCard(g)), h("div", { class: "mt14" }, pollCard(g)), h("div", { class: "mt14" }, suggestionsCard(g)), h("div", { class: "mt14" }, annoncesCard(g)), h("div", { class: "mt14" }, countCard(g)), h("div", { class: "mt14" }, voiceWelcomeCard(g)), h("div", { class: "mt14" }, autoreactCard(g)), h("div", { class: "mt14" }, legitCard(g)), h("div", { class: "mt14" }, fameCard(g)), h("div", { class: "mt14" }, iaCard()), h("div", { class: "mt14" }, imageCard(g)), h("div", { class: "mt14" }, tickets), h("div", { class: "mt14" }, avisCard), h("div", { class: "mt14" }, soutienCard));
  };
  load();
  return root;
}

/* ======================================================================
 * Statistiques : graphiques en barres (SVG fait main)
 * ====================================================================== */
const SERIES = { messages: "#9b85ff", joins: "#338ced", leaves: "#e76624" };

function statsCharts(g) {
  let days = 30;
  const body = h("div", {}, h("div", { class: "skeleton" }));
  const seg = h("div", { class: "seg" });
  const renderSeg = () => seg.replaceChildren(...[7, 30, 90].map((n) => h("button", { class: days === n ? "active" : "", onclick: () => { days = n; renderSeg(); load(); } }, `${n} j`)));
  renderSeg();
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/stats?days=${days}`).catch(() => null);
    if (!d) return body.replaceChildren(empty("😕", "Statistiques indisponibles."));
    const total = (k) => d.series.reduce((n, x) => n + (x[k] || 0), 0);
    body.replaceChildren(
      h("div", { class: "mini-stats" },
        h("div", {}, h("div", { class: "muted small" }, "Messages"), h("strong", {}, fr(total("messages")))),
        h("div", {}, h("div", { class: "muted small" }, "Arrivées"), h("strong", {}, fr(total("joins")))),
        h("div", {}, h("div", { class: "muted small" }, "Départs"), h("strong", {}, fr(total("leaves")))),
        h("div", {}, h("div", { class: "muted small" }, "Solde"), h("strong", {}, `${total("joins") - total("leaves") >= 0 ? "+" : ""}${fr(total("joins") - total("leaves"))}`))),
      h("div", { class: "chart-title mt14" }, "Messages par jour"),
      barChart(d.series, [{ key: "messages", label: "Messages", color: SERIES.messages }]),
      h("div", { class: "chart-title mt14" }, "Arrivées et départs par jour"),
      h("div", { class: "legend" }, legendItem("Arrivées", SERIES.joins), legendItem("Départs", SERIES.leaves)),
      barChart(d.series, [{ key: "joins", label: "Arrivées", color: SERIES.joins }, { key: "leaves", label: "Départs", color: SERIES.leaves }]),
      h("details", { class: "mt12" }, h("summary", {}, "Voir le tableau"), statsTable(d.series)),
      h("p", { class: "help mt8 mb0" }, d.since ? `Données enregistrées par le panneau depuis le ${fmtDate(d.since)}.` : "Le panneau commence à compter à partir de maintenant : reviens dans quelques jours.")
    );
  };
  load();
  return h("div", { class: "card mb14" }, h("div", { class: "card-head" }, h("h2", {}, "📊 Activité du serveur"), seg), body);
}
const legendItem = (label, color) => {
  const sw = h("span", { class: "legend-swatch" });
  sw.style.background = color;
  return h("span", { class: "legend-item" }, sw, label);
};
function statsTable(series) {
  return h("div", { class: "table-wrap" }, h("table", { class: "data-table" },
    h("thead", {}, h("tr", {}, h("th", {}, "Jour"), h("th", {}, "Messages"), h("th", {}, "Arrivées"), h("th", {}, "Départs"), h("th", {}, "Membres"))),
    h("tbody", {}, [...series].reverse().map((x) => h("tr", {}, h("td", {}, fmtDate(x.day)), h("td", {}, fr(x.messages)), h("td", {}, fr(x.joins)), h("td", {}, fr(x.leaves)), h("td", {}, x.members == null ? "—" : fr(x.members)))))));
}

const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const c of children) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
/** Barres verticales : une série, ou plusieurs côte à côte. Survol = info-bulle. */
function barChart(series, defs) {
  const W = 720, H = 190, padL = 36, padR = 8, padT = 10, padB = 24;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const max = niceMax(Math.max(1, ...series.flatMap((x) => defs.map((d) => x[d.key] || 0))));
  const band = innerW / series.length;
  const gap = 2;
  const groupW = Math.max(2, band * 0.72);
  const barW = Math.max(1.5, (groupW - gap * (defs.length - 1)) / defs.length);
  const y = (v) => padT + innerH - (v / max) * innerH;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": defs.map((d) => d.label).join(" et ") + " par jour" });
  // Grille discrète
  for (const t of [0, 0.5, 1]) {
    const v = Math.round(max * t);
    svg.append(s("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: t === 0 ? "axis" : "gridline" }), s("text", { x: padL - 6, y: y(v) + 4, class: "tick", "text-anchor": "end" }, fr(v)));
  }
  const step = Math.ceil(series.length / 7);
  series.forEach((x, i) => {
    const x0 = padL + i * band + (band - groupW) / 2;
    defs.forEach((d, j) => {
      const v = x[d.key] || 0;
      if (!v) return;
      const bx = x0 + j * (barW + gap), top = y(v), bh = padT + innerH - top;
      const r = Math.min(4, barW / 2, bh);
      // Coins arrondis en haut seulement, posés sur la ligne de base
      svg.append(s("path", { d: `M${bx},${top + bh}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + barW - r}Q${bx + barW},${top} ${bx + barW},${top + r}V${top + bh}Z`, fill: d.color }));
    });
    if (i % step === 0 || i === series.length - 1) {
      const [, mo, da] = x.day.split("-");
      svg.append(s("text", { x: padL + i * band + band / 2, y: H - 6, class: "tick", "text-anchor": "middle" }, `${da}/${mo}`));
    }
  });
  // Zones de survol (plus larges que les barres)
  const wrap = h("div", { class: "chart-wrap" });
  const tip = h("div", { class: "chart-tip hidden" });
  const hover = s("rect", { class: "hover-band", y: padT, height: innerH, width: band, x: 0, visibility: "hidden" });
  svg.insertBefore(hover, svg.firstChild);
  series.forEach((x, i) => {
    const hit = s("rect", { x: padL + i * band, y: padT, width: band, height: innerH, fill: "transparent" });
    hit.addEventListener("mouseenter", () => {
      hover.setAttribute("x", padL + i * band);
      hover.setAttribute("visibility", "visible");
      tip.replaceChildren(h("div", { class: "bold" }, fmtDate(x.day)), ...defs.map((d) => h("div", {}, legendItem(`${d.label} : ${fr(x[d.key] || 0)}`, d.color))));
      tip.classList.remove("hidden");
      const pct = (padL + i * band + band / 2) / W;
      tip.style.left = `${pct * 100}%`;
      tip.classList.toggle("left", pct > 0.7);
    });
    svg.append(hit);
  });
  svg.addEventListener("mouseleave", () => { tip.classList.add("hidden"); hover.setAttribute("visibility", "hidden"); });
  wrap.append(svg, tip);
  return wrap;
}

/* ======================================================================
 * Page « Historique »
 * ====================================================================== */
async function pageHistory() {
  const guilds = await api("/api/guilds");
  const filter = h("select", {}, h("option", { value: "" }, "Tous les serveurs"), guilds.map((x) => h("option", { value: x.id }, x.name)));
  const list = h("div", { class: "card" }, h("div", { class: "skeleton" }));
  const load = async () => {
    const items = await api(`/api/history?limit=300${filter.value ? `&guild=${filter.value}` : ""}`);
    list.replaceChildren(...(items.length
      ? [h("div", { class: "rows" }, items.map((e) => h("div", { class: `row-item ${e.error ? "is-error" : ""}` },
          h("div", { class: "time-col" }, h("div", {}, new Date(e.t).toLocaleDateString("fr-FR")), h("div", { class: "muted small" }, new Date(e.t).toLocaleTimeString("fr-FR"))),
          h("div", { class: "grow" }, h("div", {}, e.action), h("div", { class: "muted small" }, [e.guild, e.ip ? `IP ${e.ip}` : null].filter(Boolean).join(" · "))))))]
      : [empty("📜", "Aucune action enregistrée pour l'instant.")]));
  };
  filter.addEventListener("change", load);
  show(pageHead("Historique", "Toutes les actions faites depuis le site (les 2 000 dernières), même après un redémarrage.", h("div", { class: "select-w" }, filter)), list);
  await load();
}

/* ======================================================================
 * Page « Sauvegarde »
 * ====================================================================== */
// Mutes temporaires (/tempmute) : liste des mutes en cours + formulaire
function tempmuteCard(g) {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  let picker = memberPicker(g);
  const pickerBox = h("div", {}, picker.el);
  const dur = h("input", { placeholder: "30m, 2h, 1h30, 3j, 2sem, 1mois…", maxlength: 30 });
  const reason = h("input", { placeholder: "Raison (facultatif)", maxlength: 400 });
  const go = h("button", { class: "btn primary" }, "🔇 Rendre muet");
  go.addEventListener("click", async () => {
    if (!picker.get()) return toast("Choisis un membre", false);
    if (!dur.value.trim()) return toast("Indique une durée", false);
    const r = await act(go, () => api(`/api/guilds/${g.id}/tempmutes`, { add: picker.get(), duree: dur.value.trim(), raison: reason.value.trim() || null }), "Membre rendu muet 🔇").catch(() => null);
    if (r) {
      picker = memberPicker(g);
      pickerBox.replaceChildren(picker.el);
      dur.value = "";
      reason.value = "";
      render(r);
    }
  });
  const form = h("div", { class: "grid three mt12" }, field("Membre", pickerBox), field("Durée", dur), field("Raison", reason));
  const render = (d) => {
    if (!d.available) return card.remove();
    card.replaceChildren(
      h("div", { class: "card-head" }, h("h2", {}, `⏳ Mutes temporaires (${d.list.length})`)),
      h("p", { class: "muted" }, "Le membre ne peut plus écrire, parler ni réagir jusqu'à la fin. Jusqu'à 1 an : au-delà de 28 jours, le bot renouvelle l'exclusion Discord tout seul. Il est remis si le membre quitte et revient. Sur Discord : /tempmute et /tempmutes."),
      d.list.length
        ? h("div", { class: "rows" }, d.list.map((m) => h("div", { class: "row-item" },
            avatar(m.user?.avatar, "avatar sm"),
            h("div", { class: "grow" },
              h("a", { class: "bold", href: `#/serveurs/${g.id}/membres/${m.userId}` }, m.user?.display || m.user?.name || m.tag),
              h("div", { class: "muted small" }, `Fin : ${fmtDate(m.until, true)} (dans ${duration(m.until - Date.now())})${m.reason ? ` · ${m.reason}` : ""}`)),
            h("button", { class: "btn small", onclick: async (e) => {
              const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/tempmutes`, { remove: m.userId }), "🔊 Mute levé").catch(() => null);
              if (r) render(r);
            } }, "🔊 Lever"))))
        : h("p", { class: "muted m0" }, "Personne n'est muet en ce moment."),
      form,
      h("div", { class: "mt12" }, go));
  };
  api(`/api/guilds/${g.id}/tempmutes`).then(render).catch(() => card.remove());
  return card;
}

// Sauvegarde automatique dans un salon Discord privé (extensions/sauvegarde-discord.js)
function discordBackupCard() {
  const card = h("div", { class: "card" }, h("div", { class: "skeleton small-skel" }));
  const every = (n) => (n < 60 ? `toutes les ${n} min` : n === 60 ? "toutes les heures" : n < 1440 ? `toutes les ${n / 60} h` : "une fois par jour");
  const REASONS = { auto: "automatique", arret: "avant un arrêt", manuel: "manuelle" };
  const load = () => api("/api/sauvegarde-discord").then(render).catch((e) => card.replaceChildren(h("h2", {}, "☁️ Sauvegarde dans Discord"), h("p", { class: "muted m0" }, `😕 ${e.message}`)));
  const send = async (body, okMsg, btn) => {
    const r = await act(btn, () => api("/api/sauvegarde-discord", body), okMsg).catch(() => null);
    if (r) load();
  };
  const render = (d) => {
    if (!d.available) return card.remove();
    if (d.disabledByEnv) {
      return card.replaceChildren(h("h2", {}, "☁️ Sauvegarde dans Discord"),
        h("p", { class: "muted m0" }, "🔴 Désactivée par la variable d'environnement SAUVEGARDE_DISCORD=0. Retire-la sur Render pour la réactiver."));
    }
    const interval = h("select", {}, d.intervals.map((n) => h("option", { value: String(n) }, every(n))));
    interval.value = String(d.intervalMin);
    interval.addEventListener("change", () => send({ intervalMin: Number(interval.value) }, "Fréquence enregistrée ✅", null));
    const keep = h("select", {}, [3, 5, 10, 15, 25].map((n) => h("option", { value: String(n) }, `${n} dernières`)));
    keep.value = String([3, 5, 10, 15, 25].includes(d.keep) ? d.keep : 10);
    keep.addEventListener("change", () => send({ keep: Number(keep.value) }, "Enregistré ✅", null));
    const now = h("button", { class: "btn primary" }, "☁️ Sauvegarder maintenant");
    now.addEventListener("click", async () => {
      const r = await act(now, () => api("/api/sauvegarde-discord/maintenant", {}), null).catch(() => null);
      if (r) {
        toast(`Sauvegarde envoyée ✅ (${r.files} fichiers)`);
        load();
      }
    });
    const restoreBtn = (b) => h("button", { class: "btn small danger", onclick: async (e) => {
      if (!confirm(`Remplacer TOUTES les données actuelles du bot par la sauvegarde du ${fmtDate(b.createdAt, true)} ? Le bot va redémarrer.`)) return;
      const r = await act(e.currentTarget, () => api("/api/sauvegarde-discord/restaurer", { messageId: b.messageId }), null).catch(() => null);
      if (!r) return;
      show(h("div", { class: "card" }, empty("♻️", "Sauvegarde remise. Le bot redémarre pour l'appliquer…"), h("p", { class: "help center" }, "Sur Render, il est relancé tout seul (environ 1 minute). Sur ton PC, relance-le à la main.")));
      waitForRestart();
    } }, "♻️ Restaurer");
    const statusText = d.lastError
      ? h("p", { class: "small warn-text" }, `⚠️ ${d.lastError}`)
      : d.lastUploadAt
        ? h("p", { class: "small muted" }, `✅ Dernière sauvegarde : ${fmtDate(d.lastUploadAt, true)} · ${plural(d.lastFiles, "fichier")} · ${(d.lastSize / 1024).toFixed(1)} Ko`)
        : h("p", { class: "small muted" }, d.ready ? "La première sauvegarde part dans moins d'une minute." : "En attente de la connexion du bot à Discord…");
    card.replaceChildren(
      h("div", { class: "card-head" }, h("h2", {}, "☁️ Sauvegarde automatique dans Discord"),
        h("label", { class: "inline-toggle" }, h("span", { class: "muted small" }, "Activée"),
          toggle(d.enabled, (e) => send({ enabled: e.target.checked }, e.target.checked ? "Sauvegarde automatique activée ✅" : "Sauvegarde automatique coupée", null)))),
      h("p", { class: "muted" }, "Render efface le disque à chaque redémarrage ou mise à jour. Le bot envoie donc ses données dans un salon privé ",
        h("strong", {}, d.channelName ? `#${d.channelName}` : "#sauvegarde-bot"),
        " (seuls le bot et les administrateurs le voient), et les récupère tout seul au démarrage. Une sauvegarde part aussi juste avant chaque arrêt."),
      d.restoredAt ? h("p", { class: "small ok-text" }, `♻️ Données récupérées depuis Discord le ${fmtDate(d.restoredAt, true)}.`) : null,
      statusText,
      h("div", { class: "grid two mt12" }, field("Fréquence (si quelque chose a changé)", interval), field("Sauvegardes gardées dans le salon", keep)),
      h("div", { class: "mt12" }, now),
      h("h3", { class: "mt14" }, `Sauvegardes dans le salon (${d.backups.length})`),
      d.listError
        ? h("p", { class: "small warn-text" }, `⚠️ ${d.listError}`)
        : d.backups.length
          ? h("div", { class: "rows" }, d.backups.map((b, i) => h("div", { class: "row-item" },
              h("div", { class: "num" }, "💾"),
              h("div", { class: "grow" },
                h("div", { class: "bold" }, fmtDate(b.createdAt, true), i === 0 ? h("span", { class: "pill ml8" }, "La plus récente") : null),
                h("div", { class: "muted small" }, [b.files != null ? plural(b.files, "fichier") : null, `${(b.size / 1024).toFixed(1)} Ko`, REASONS[b.reason] || null].filter(Boolean).join(" · "))),
              restoreBtn(b))))
          : h("p", { class: "muted m0" }, "Aucune sauvegarde dans le salon pour l'instant."));
  };
  load();
  return card;
}

async function pageBackup() {
  const dl = h("button", { class: "btn primary" }, "⬇️ Télécharger une sauvegarde");
  dl.addEventListener("click", () => act(dl, async () => {
    const res = await fetch("/api/backup", { headers: { "X-Panel": "1" }, credentials: "same-origin" });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erreur ${res.status}`);
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "sauvegarde-bot.json";
    const a = h("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }, "Sauvegarde téléchargée ✅"));

  const file = h("input", { type: "file", accept: ".json,application/json" });
  const info = h("div", { class: "help mt8 mb0" });
  const restore = h("button", { class: "btn danger", disabled: true }, "♻️ Restaurer cette sauvegarde");
  let backup = null;
  file.addEventListener("change", async () => {
    backup = null;
    restore.disabled = true;
    info.textContent = "";
    const f = file.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.format !== "discord-bot-backup") throw new Error("Ce fichier n'est pas une sauvegarde du bot.");
      backup = data;
      restore.disabled = false;
      info.textContent = `Sauvegarde du ${fmtDate(data.createdAt, true)} · ${Object.keys(data.files).length} fichier(s).`;
    } catch (e) {
      info.textContent = `❌ ${e.message.includes("JSON") ? "Fichier illisible." : e.message}`;
    }
  });
  restore.addEventListener("click", async () => {
    if (!backup || !confirm("Remplacer TOUTES les données actuelles du bot par cette sauvegarde ? Le bot va redémarrer.")) return;
    try {
      await act(restore, () => api("/api/restore", backup), null);
      show(h("div", { class: "card" }, empty("♻️", "Sauvegarde envoyée. Le bot redémarre pour l'appliquer…"), h("p", { class: "help center" }, "Sur Render, il est relancé tout seul (environ 1 minute). Sur ton PC, relance-le à la main.")));
      waitForRestart();
    } catch {}
  });

  show(
    pageHead("Sauvegarde", "Garde une copie de toutes les données du bot : configuration des serveurs, niveaux, économie, avertissements, giveaways, tickets…"),
    discordBackupCard(),
    h("div", { class: "grid two mt14" },
      h("div", { class: "card" }, h("h2", {}, "⬇️ Sauvegarder"), h("p", { class: "muted" }, "Télécharge un fichier avec toutes les données. Fais-le régulièrement, et avant chaque grosse modification."), dl,
        h("p", { class: "help mt12 mb0" }, "Le mot de passe du panneau et les connexions ne sont jamais inclus.")),
      h("div", { class: "card" }, h("h2", {}, "♻️ Restaurer"), h("p", { class: "muted" }, "Remplace les données actuelles par celles d'une sauvegarde. Le bot redémarre pour l'appliquer."), h("p", { class: "help" }, "La sauvegarde remise est aussi envoyée dans le salon de sauvegarde Discord : elle tient même si Render efface le disque."), field("Fichier de sauvegarde", file), info, h("div", { class: "mt12" }, restore)))
  );
}
async function waitForRestart() {
  live.close();
  const s = await waitFor((x) => x.online || x.offline, 5000, 60);
  if (!s) return;
  toast("Le bot est de retour ✅");
  live.connect();
  location.hash = "#/";
  router();
}

/* ======================================================================
 * Onglet « Classements » : les images de /classementmessage et /classementvocal
 * ====================================================================== */
function tabBoards(g) {
  const root = h("div", {}, h("div", { class: "grid two" }, h("div", { class: "skeleton tall" }), h("div", { class: "skeleton tall" })));
  const INFO = {
    messages: ["💬 Messages", "Top 10 des membres qui ont envoyé le plus de messages cette semaine."],
    vocal: ["🎙️ Vocal", "Top 10 des membres qui ont passé le plus de temps en vocal cette semaine."],
  };
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/leaderboards`).catch((e) => ({ error: e.message }));
    if (d.error) return root.replaceChildren(h("div", { class: "card" }, empty("😕", d.error)));
    const cards = Object.entries(d).map(([key, b]) => {
      const [title, desc] = INFO[key] || [key, ""];
      return h("div", { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, title),
          h("div", { class: "actions" },
            h("button", { class: "btn small", title: "Actualiser", onclick: () => load() }, "🔄"),
            h("button", { class: "btn small primary", onclick: () => commandDialog(g, { name: b.command, title: `Publier le classement ${key === "vocal" ? "vocal" : "des messages"}`, desc: "L'image est postée dans le salon choisi, comme si tu tapais la commande.", confirmLabel: "Publier" }) }, "📢 Publier"))),
        h("p", { class: "muted mt0" }, desc, " ", h("code", { class: "dinline" }, `/${b.command}`)),
        b.image
          ? h("a", { href: b.image, download: `${b.command}.jpg`, title: "Télécharger l'image" }, h("img", { class: "board-img", src: b.image, alt: title }))
          : empty("🖼️", "Image indisponible sur cet hébergeur (bibliothèque d'images absente)."),
        h("p", { class: "help mt8 mb0" }, b.count ? `${plural(b.count, "membre")} classé${b.count > 1 ? "s" : ""} · remis à zéro chaque lundi.` : "Personne n'est encore classé cette semaine · remis à zéro chaque lundi."));
    });
    root.replaceChildren(h("div", { class: "grid two board-wrap" }, cards));
  };
  load();
  return root;
}

/* ======================================================================
 * Onglet « Règlement & hiérarchie » (/reglementdefinir, /hierarchiedefinir…)
 * ====================================================================== */
const hexColor = (n) => `#${Number(n ?? 0x7c5cff).toString(16).padStart(6, "0")}`;
function tabDocs(g) {
  return [docCard(g, "reglement"), h("div", { class: "mt14" }, docCard(g, "hierarchie"))];
}
function docCard(g, kind) {
  const isRules = kind === "reglement";
  const card = h("div", { class: "card" }, h("div", { class: "skeleton" }));
  const load = async () => {
    const d = await api(`/api/guilds/${g.id}/doc/${kind}`).catch((e) => ({ error: e.message }));
    if (d.error) return card.replaceChildren(empty("😕", d.error));
    const v = d.value || {};
    const counter = (input, max) => {
      const c = h("span", { class: "muted small" }, `${input.value.length} / ${max}`);
      input.addEventListener("input", () => (c.textContent = `${input.value.length} / ${max}`));
      return c;
    };
    const title = h("input", { maxlength: 256, value: v.title ?? (isRules ? "📜 Règlement du serveur" : "📊 Hiérarchie du serveur") });
    const text = h("textarea", { maxlength: 4000, rows: 12, placeholder: isRules ? "1. Respecte tout le monde\n2. Pas de spam ni de pub\n3. …" : "@Fondateur — gère le serveur\n@Admin\n@Modérateur\n# Les membres\n@Membre" });
    text.value = v.text ?? (isRules ? "" : d.suggestion ?? "");
    const more = h("textarea", { maxlength: 4000, rows: 4, placeholder: "Facultatif : si le règlement est long, continue ici" });
    more.value = v.more ?? "";
    const image = h("input", { maxlength: 500, placeholder: "https://… (facultatif)", value: v.image ?? "" });
    const color = h("input", { type: "color", value: hexColor(v.color) });
    const members = h("input", { type: "checkbox", checked: v.members !== false });
    const preview = h("div", { class: "doc-preview" });
    const showPreview = (p, mentions) => {
      g._mentions = { ...(g._mentions || {}), ...(mentions || {}) };
      preview.replaceChildren(...(p ? p.map((m) => discordMessage(g, m)) : [h("p", { class: "muted center" }, isRules ? "Pas encore de règlement enregistré." : "Pas encore de hiérarchie enregistrée.")]));
    };
    showPreview(d.preview, d.mentions);

    const body = () => (isRules
      ? { title: title.value, text: text.value, more: more.value, image: image.value, color: color.value }
      : { title: title.value, text: text.value, color: color.value, members: members.checked });
    const saveBtn = h("button", { class: "btn primary", onclick: async (e) => {
      const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/doc/${kind}`, body()), isRules ? "Règlement enregistré ✅" : "Hiérarchie enregistrée ✅").catch(() => null);
      if (r) { showPreview(r.preview, r.mentions); publishRow.classList.remove("hidden"); delBtn.classList.remove("hidden"); }
    } }, "💾 Enregistrer");
    const delBtn = h("button", { class: `btn ghost danger-text ${d.value ? "" : "hidden"}`, onclick: async (e) => {
      if (!confirm(isRules ? "Supprimer le règlement enregistré ?" : "Supprimer la hiérarchie enregistrée ?")) return;
      const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/doc/${kind}`, { clear: true }), "Supprimé").catch(() => null);
      if (r) load();
    } }, "🗑 Supprimer");
    const channel = channelSelect(g.channels, null, "— Choisis un salon —");
    const publishRow = h("div", { class: `publish-row ${d.value ? "" : "hidden"}` },
      channel,
      h("button", { class: "btn", onclick: async (e) => {
        if (!channel.value) return toast("Choisis d'abord un salon", false);
        const r = await act(e.currentTarget, () => api(`/api/guilds/${g.id}/doc/${kind}/publier`, { channelId: channel.value }), null).catch(() => null);
        if (r) toast(isRules ? "Règlement publié 📜" : "Hiérarchie publiée 📊");
      } }, "📤 Publier dans ce salon"));

    card.replaceChildren(
      h("div", { class: "card-head" }, h("h2", {}, isRules ? "📜 Règlement" : "📊 Hiérarchie"), h("span", { class: "pill" }, isRules ? "/reglementafficher" : "/hierarchieafficher")),
      h("p", { class: "muted" }, isRules
        ? "Écris le règlement de ton serveur. Les membres le voient avec /reglementafficher, ou tu le publies dans un salon."
        : "Un rang par ligne, du plus haut au plus bas. Une ligne qui commence par le nom d'un rôle (ex. « @Admin — gère le serveur ») affiche le rôle et ses membres. Une ligne qui commence par # devient un titre."),
      h("div", { class: "grid two doc-grid" },
        h("div", {},
          field("Titre", title),
          field("Texte", text, counter(text, 4000)),
          isRules ? field("Suite (facultatif)", more, counter(more, 4000)) : null,
          isRules ? field("Image (lien)", image) : null,
          h("div", { class: "doc-options" },
            field("Couleur", color),
            isRules ? null : h("div", { class: "check" }, sw(members), h("span", {}, "Montrer les membres de chaque rôle"))),
          isRules ? null : h("button", { class: "btn small ghost", onclick: () => {
            if (text.value.trim() && !confirm("Remplacer le texte par la liste des rôles du serveur ?")) return;
            text.value = d.suggestion ?? "";
            text.dispatchEvent(new Event("input"));
          } }, "✨ Proposer à partir des rôles du serveur"),
          h("div", { class: "actions mt12" }, saveBtn, delBtn)),
        h("div", {}, h("div", { class: "muted small mb8" }, "Aperçu (après enregistrement)"), preview, publishRow)));
  };
  load();
  return card;
}

/* ======================================================================
 * Page « Messages privés » : parler aux membres en MP, au nom du bot
 * ====================================================================== */
const DM_G = { roles: [], allChannels: [] }; // pas de serveur en MP : mentions affichées génériquement
let dmView = null; // fonction appelée quand un MP arrive pendant que la page est ouverte
function setDmBadge(n) {
  const b = $("#dm-badge");
  if (!b) return;
  b.textContent = n > 99 ? "99+" : String(n || "");
  b.classList.toggle("hidden", !n);
}
async function refreshDmBadge() {
  const d = await api("/api/dms").catch(() => null);
  if (d) setDmBadge(d.unread);
}
function onDmEvent(d) {
  if (typeof d.unread === "number") setDmBadge(d.unread);
  if (dmView) dmView(d);
  else if (d.message?.from === "user") toast("💬 Nouveau message privé reçu");
}
const timeShort = (ts) => {
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
};

async function pageDms(uid) {
  const list = h("div", { class: "dm-list" });
  const search = h("input", { type: "search", placeholder: "Écrire à… (pseudo ou ID)", autocomplete: "off" });
  const results = h("div", { class: "picker-menu hidden" });
  const chat = h("div", { class: "dm-chat" });
  const layout = h("div", { class: `dm-layout ${uid ? "has-chat" : ""}` },
    h("div", { class: "card dm-side" }, h("div", { class: "picker" }, h("div", { class: "search" }, search), results), list),
    h("div", { class: "card dm-main" }, chat));

  let conversations = [];
  const renderList = () => {
    list.replaceChildren(...(conversations.length
      ? conversations.map((c) => h("a", { class: `dm-item ${c.userId === uid ? "active" : ""}`, href: `#/messages/${c.userId}` },
          avatar(c.user?.avatar, "avatar sm"),
          h("div", { class: "grow" },
            h("div", { class: "dm-item-top" }, h("span", { class: "name" }, c.user?.name ?? c.userId), h("span", { class: "muted small" }, timeShort(c.lastAt))),
            h("div", { class: `muted small dm-preview ${c.unread ? "unread" : ""}` }, c.last.from === "bot" ? "Toi : " : "", c.last.content || "…")),
          c.unread ? h("span", { class: "nav-badge" }, String(c.unread)) : null))
      : [h("p", { class: "muted small center" }, "Aucune conversation. Cherche un membre au-dessus pour lui écrire.")]));
  };
  const loadList = async () => {
    const d = await api("/api/dms");
    conversations = d.conversations;
    setDmBadge(d.unread);
    renderList();
  };

  // Recherche d'un membre pour démarrer une conversation
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    const q = search.value.trim();
    if (q.length < 2) return results.classList.add("hidden");
    timer = setTimeout(async () => {
      const found = await api(`/api/dms/search?q=${encodeURIComponent(q)}`).catch(() => []);
      results.replaceChildren(...(found.length
        ? found.map((m) => h("a", { class: "picker-item", href: `#/messages/${m.id}` }, avatar(m.avatar, "avatar sm"),
            h("div", {}, h("div", { class: "bold" }, m.display || m.name), h("div", { class: "muted small" }, m.guild ? `${m.name} · ${m.guild}` : m.name))))
        : [h("div", { class: "picker-empty" }, "Aucun membre trouvé")]));
      results.classList.remove("hidden");
    }, 250);
  });
  search.addEventListener("blur", () => setTimeout(() => results.classList.add("hidden"), 200));

  // Conversation ouverte
  let messagesBox = null;
  const bubble = (m) => h("div", { class: `dm-msg ${m.from === "bot" ? "me" : "them"}` },
    h("div", { class: "dm-bubble" },
      m.content ? h("div", { class: "text" }, md(DM_G, m.content)) : null,
      ...(m.embeds || []).map((e) => h("div", { class: "dm-embed" }, md(DM_G, e))),
      ...(m.attachments || []).map((a) => a.image
        ? h("a", { href: a.url, target: "_blank", rel: "noopener" }, h("img", { class: "dattach", src: a.url, alt: a.name }))
        : h("a", { href: a.url, target: "_blank", rel: "noopener" }, `📎 ${a.name}`))),
    h("div", { class: "dm-meta" }, m.from === "bot" ? (m.fromPanel ? "Envoyé depuis le site · " : "Envoyé par le bot · ") : "", new Date(m.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })));
  const scrollDown = () => messagesBox && (messagesBox.scrollTop = messagesBox.scrollHeight);

  async function openChat() {
    if (!uid) {
      chat.replaceChildren(empty("💬", "Choisis une conversation, ou cherche un membre pour lui écrire au nom du bot."));
      return;
    }
    chat.replaceChildren(h("div", { class: "skeleton tall" }));
    let d;
    try {
      d = await api(`/api/dms/${uid}`);
    } catch (e) {
      return chat.replaceChildren(empty("😕", e.message));
    }
    setDmBadge(d.unread);
    const c = conversations.find((x) => x.userId === uid);
    if (c) { c.unread = 0; renderList(); }
    messagesBox = h("div", { class: "dm-messages" },
      d.messages.length ? d.messages.map(bubble) : h("p", { class: "muted center" }, "Aucun message pour l'instant. Écris le premier !"));
    const input = h("textarea", { placeholder: `Écrire à ${d.user.display || d.user.name}… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)`, maxlength: 2000, rows: 2 });
    const counter = h("span", { class: "muted small" }, "0 / 2000");
    const sendBtn = h("button", { class: "btn primary", type: "submit" }, "Envoyer");
    input.addEventListener("input", () => (counter.textContent = `${input.value.length} / 2000`));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    const form = h("form", {
      class: "dm-composer",
      onsubmit: async (e) => {
        e.preventDefault();
        const content = input.value.trim();
        if (!content) return;
        try {
          const r = await act(sendBtn, () => api(`/api/dms/${uid}`, { content }), null);
          input.value = "";
          counter.textContent = "0 / 2000";
          addMessage(r.message);
          input.focus();
        } catch {}
      },
    }, input, h("div", { class: "dm-composer-bar" }, counter, sendBtn));
    const addMessage = (m) => {
      if (!m || messagesBox.querySelector(`[data-id="${m.id}"]`)) return;
      messagesBox.querySelector("p.center")?.remove();
      const el = bubble(m);
      el.dataset.id = m.id;
      messagesBox.append(el);
      scrollDown();
    };
    d.messages.forEach((m, i) => (messagesBox.children[i].dataset.id = m.id));
    chat.replaceChildren(
      h("div", { class: "dm-head" },
        h("a", { class: "back dm-back", href: "#/messages" }, "←"),
        avatar(d.user.avatar, "avatar sm"),
        h("div", { class: "grow" }, h("div", { class: "bold" }, d.user.display || d.user.name), h("div", { class: "muted small" }, d.user.name, d.guilds.length ? ` · ${d.guilds.join(", ")}` : " · aucun serveur en commun"))),
      messagesBox,
      d.user.bot ? h("p", { class: "muted center" }, "On ne peut pas écrire à un bot.") : form);
    scrollDown();
    if (!d.user.bot) input.focus();
    openChat.add = addMessage;
  }

  dmView = (ev) => {
    if (ev.userId === uid && openChat.add) {
      openChat.add(ev.message);
      if (ev.message.from === "user") api(`/api/dms/${uid}/read`, {}).then((r) => setDmBadge(r.unread)).catch(() => {});
    } else if (ev.message?.from === "user") toast("💬 Nouveau message privé");
    loadList().catch(() => {});
  };
  pageCleanup.push(() => (dmView = null));

  show(pageHead("Messages privés", "Parle aux membres en message privé, au nom du bot. Leurs réponses arrivent ici en direct."), layout);
  await loadList();
  await openChat();
}

start();
