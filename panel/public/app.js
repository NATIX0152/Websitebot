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
  const s = await api("/api/status");
  lastStatus = s;
  const img = $("#bot-avatar");
  if (!img.dataset.fallback) {
    img.dataset.fallback = "1";
    img.addEventListener("error", () => { if (img.src !== DEFAULT_AVATAR) img.src = DEFAULT_AVATAR; });
  }
  const want = s.avatar || DEFAULT_AVATAR;
  if (img.getAttribute("src") !== want) img.src = want;
  $("#bot-name").textContent = s.tag || "Bot";
  $("#bot-dot").className = `dot ${s.online ? "ok" : "off"}`;
  const st = $("#bot-state");
  st.textContent = s.online ? `En ligne · ${s.ping} ms` : "Hors ligne";
  st.className = `pill ${s.online ? "ok" : "off"}`;
  return s;
}

/* ---------- Pages ---------- */
let pageTimer = null;
let logsTimer = null;
function stopPolling() {
  clearInterval(pageTimer);
  clearInterval(logsTimer);
  pageTimer = logsTimer = null;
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
  const heroPill = h("span", { class: `pill ${s0.online ? "ok" : "off"}` }, s0.online ? "En ligne" : "Hors ligne");
  const hero = h(
    "div",
    { class: "hero" },
    h("div", { class: "avatar-wrap lg" }, avatar(s0.avatar, "avatar lg"), heroDot),
    h(
      "div",
      { class: "info" },
      h("h1", {}, s0.tag || "Ton bot"),
      h("div", { class: "muted" }, s0.online ? "Tout fonctionne. Voici l'état de ton bot en direct." : "Le bot n'est pas connecté à Discord."),
      h("div", { class: "meta" }, heroPill, h("span", { class: "pill brand" }, plural(s0.guilds, "serveur")), h("span", { class: "pill" }, `ID ${s0.id || "?"}`))
    ),
    h(
      "div",
      { class: "actions" },
      s0.invite ? h("a", { class: "btn primary", href: s0.invite, target: "_blank", rel: "noopener" }, "➕ Inviter le bot") : null
    )
  );

  const top = guilds.slice(0, 6);
  show(
    hero,
    stats,
    h(
      "div",
      { class: "grid two mt14" },
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, "🌐 Tes serveurs"), h("a", { href: "#/serveurs" }, "Tout voir →")),
        top.length
          ? h("div", { class: "guild-list" }, top.map(guildCard))
          : empty("📭", "Le bot n'est sur aucun serveur. Invite-le avec le bouton en haut.")
      ),
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("h2", {}, "⚡ Actions rapides")),
        settingRow("🔄", "Recharger les commandes slash", "Si une commande n'apparaît pas sur Discord.",
          h("button", { class: "btn small", onclick: (e) => act(e.target, () => api("/api/commands/reload", {}), "Commandes slash rechargées ✅") }, "Recharger")),
        settingRow("🎭", "Changer le statut", "Statut et activité affichés sur Discord.", h("a", { class: "btn small", href: "#/statut" }, "Ouvrir")),
        settingRow("🖥️", "Voir la console", "Ce que le bot écrit, en direct.", h("a", { class: "btn small", href: "#/console" }, "Ouvrir")),
        settingRow("⏻", "Arrêter le bot", "Il faudra le relancer depuis ton hébergeur.", h("button", { class: "btn small danger", onclick: stopBot }, "Arrêter"))
      )
    )
  );

  pageTimer = setInterval(async () => {
    const s = await refreshStatus().catch(() => null);
    if (!s) return;
    fillStats(s);
    heroDot.className = `dot ${s.online ? "ok" : "off"}`;
    heroPill.className = `pill ${s.online ? "ok" : "off"}`;
    heroPill.textContent = s.online ? "En ligne" : "Hors ligne";
  }, 10000);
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
  ["protections", "🛡️ Protections"],
  ["logs", "📜 Logs"],
  ["bienvenue", "👋 Arrivées / départs"],
  ["niveaux", "📈 Niveaux & économie"],
  ["message", "✉️ Envoyer un message"],
];

async function pageGuild(id, tab = "infos") {
  const g = await api(`/api/guilds/${id}`);
  const reload = (t = tab) => pageGuild(id, t);
  const active = Object.values(g.protections).filter(Boolean).length;
  const body = h("div");
  const tabs = h(
    "div",
    { class: "tabs" },
    GUILD_TABS.map(([key, label]) => h("button", { class: key === tab ? "active" : "", onclick: () => (location.hash = `#/serveurs/${id}/${key}`) }, label))
  );
  const renderers = { infos: tabInfos, protections: tabProtections, logs: tabLogs, bienvenue: tabWelcome, niveaux: tabLevels, message: tabMessage };
  body.append(...[].concat((renderers[tab] || tabInfos)(g, reload)));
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
  return h("div", { class: "grid two" }, card("arrivee", "👋 Arrivées", "Message quand quelqu'un rejoint."), card("depart", "🚪 Départs", "Message quand quelqu'un part."));
}

function tabLevels(g, reload) {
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
      h("p", { class: "help" }, `🎁 ${plural(Object.keys(L.rewards || {}).length, "récompense")} de rôle (à gérer avec /niveaux sur Discord).`),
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
      h("p", { class: "help mt12" }, `🛍️ ${plural((E.shop || []).length, "article")} en boutique (à gérer avec /eco sur Discord).`),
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
  const pEmbed = h("div", { class: "dembed hidden" }, pEmbedTitle, pEmbedText);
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
  logsTimer = setInterval(() => poll().catch(() => {}), 2000);
}

/* ---------- Navigation ---------- */
async function router() {
  stopPolling();
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const page = parts[0] || "";
  const nav = { "": "dashboard", serveurs: "guilds", statut: "presence", console: "console" }[page] || "dashboard";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === nav));
  const titles = { dashboard: "Tableau de bord", guilds: "Serveurs", presence: "Statut du bot", console: "Console" };
  document.title = `${titles[nav]} · Panneau du bot`;
  loading();
  try {
    if (page === "serveurs" && parts[1]) await pageGuild(parts[1], parts[2]);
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
  router();
  if (!statusTimer) statusTimer = setInterval(() => {
    if (!$("#app").classList.contains("hidden")) refreshStatus().catch(() => {});
  }, 30000);
}
start();
