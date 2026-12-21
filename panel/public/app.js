"use strict";

/* ---------- Outils ---------- */
const $ = (sel) => document.querySelector(sel);
const view = $("#view");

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
const initials = (name) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase();
const guildIcon = (g) => (g.icon ? h("img", { class: "guild-icon", src: g.icon, alt: "" }) : h("div", { class: "guild-icon" }, initials(g.name)));

function toggle(checked, onchange) {
  return h("label", { class: "switch" }, h("input", { type: "checkbox", checked, onchange }), h("span"));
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
const field = (label, input, help) => h("label", { class: "field" }, h("span", {}, label), input, help ? h("div", { class: "help" }, help) : null);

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
  if (s.avatar) $("#bot-avatar").src = s.avatar;
  $("#bot-name").textContent = s.tag || "Bot";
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
  const render = (s) => {
    view.replaceChildren(
      h("h1", {}, "Tableau de bord"),
      h("p", { class: "muted" }, s.online ? `${s.tag} est en ligne.` : "Le bot n'est pas connecté à Discord."),
      h(
        "div",
        { class: "grid" },
        stat("État", s.online ? "🟢 En ligne" : "🔴 Hors ligne"),
        stat("Latence", s.online ? `${s.ping} ms` : "—"),
        stat("Connecté depuis", s.online ? duration(s.uptime) : "—"),
        stat("Serveurs", fr(s.guilds)),
        stat("Membres", fr(s.members)),
        stat("Mémoire", `${s.memoryMb} Mo`)
      ),
      h("div", { class: "section-title" }, h("h2", {}, "Actions rapides")),
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "actions" },
          s.invite ? h("a", { class: "btn", href: s.invite, target: "_blank", rel: "noopener" }, "🔗 Lien d'invitation") : null,
          h("button", { class: "btn", onclick: (e) => act(e.target, () => api("/api/commands/reload", {}), "Commandes slash rechargées ✅") }, "🔄 Recharger les commandes slash"),
          h("button", { class: "btn danger", onclick: stopBot }, "⏻ Arrêter le bot")
        ),
        h("p", { class: "help mt12 mb0" }, "Après un arrêt, le bot (et ce panneau) ne revient que quand tu le relances depuis ton hébergeur.")
      )
    );
  };
  render(await refreshStatus());
  pageTimer = setInterval(async () => render(await refreshStatus()), 10000);
}
const stat = (label, value) => h("div", { class: "card stat" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value));

async function stopBot(e) {
  if (!confirm("Arrêter le bot ? Il faudra le relancer depuis ton hébergeur.")) return;
  await act(e.target, () => api("/api/stop", {}), "Arrêt en cours…");
}

async function pageGuilds() {
  const guilds = await api("/api/guilds");
  view.replaceChildren(
    h("h1", {}, "Serveurs"),
    h("p", { class: "muted" }, `Le bot est sur ${guilds.length} serveur(s). Clique sur un serveur pour le configurer.`),
    guilds.length
      ? h(
          "div",
          { class: "guild-list" },
          guilds.map((g) =>
            h("a", { class: "guild-item", href: `#/serveurs/${g.id}` }, guildIcon(g), h("div", {}, h("div", { class: "bold" }, g.name), h("div", { class: "muted" }, `${fr(g.members)} membres`)))
          )
        )
      : h("div", { class: "card" }, "Le bot n'est sur aucun serveur pour l'instant. Utilise le lien d'invitation du tableau de bord.")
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
  const body = h("div");
  const tabs = h(
    "div",
    { class: "tabs" },
    GUILD_TABS.map(([key, label]) => h("button", { class: key === tab ? "active" : "", onclick: () => (location.hash = `#/serveurs/${id}/${key}`) }, label))
  );
  view.replaceChildren(
    h("a", { href: "#/serveurs" }, "← Tous les serveurs"),
    h("div", { class: "guild-head mt12" }, guildIcon(g), h("div", {}, h("h1", { class: "m0" }, g.name), h("div", { class: "muted" }, `${fr(g.members)} membres`))),
    tabs,
    body
  );
  const renderers = { infos: tabInfos, protections: tabProtections, logs: tabLogs, bienvenue: tabWelcome, niveaux: tabLevels, message: tabMessage };
  body.append(...[].concat((renderers[tab] || tabInfos)(g, reload)));
}

function tabInfos(g) {
  return [
    h(
      "div",
      { class: "grid" },
      stat("Membres", fr(g.members)),
      stat("Salons", fr(g.channelsCount)),
      stat("Rôles", fr(g.rolesCount)),
      stat("Boosts", fr(g.boosts)),
      stat("Créé le", new Date(g.createdAt).toLocaleDateString("fr-FR"))
    ),
    h(
      "div",
      { class: "card mt14" },
      h("div", { class: "row" }, h("span", { class: "muted" }, "Propriétaire :"), g.owner.avatar ? h("img", { class: "avatar sm", src: g.owner.avatar, alt: "" }) : null, h("strong", {}, g.owner.name)),
      h("div", { class: "muted mt8" }, `ID du serveur : ${g.id}`)
    ),
    h(
      "div",
      { class: "card" },
      h("h3", {}, "Zone dangereuse"),
      h("p", { class: "muted" }, "Faire quitter ce serveur au bot. Il faudra le réinviter pour revenir."),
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
        "Quitter ce serveur"
      )
    ),
  ];
}

const PROTECTION_INFO = {
  antiraid: ["Anti-raid", "Bloque les arrivées massives de comptes (raids)."],
  antinuke: ["Anti-nuke", "Annule les suppressions massives de salons/rôles et sanctionne l'auteur."],
  antilink: ["Anti-lien", "Supprime les liens envoyés par les membres sans permission."],
  antispam: ["Anti-spam", "Sanctionne les membres qui envoient trop de messages trop vite."],
  antiinsulte: ["Anti-insulte", "Supprime les messages contenant des insultes."],
};

function tabProtections(g, reload) {
  const setProt = (key) => (e) => {
    const value = e.target.checked;
    act(null, () => api(`/api/guilds/${g.id}/protections`, { key, value }), `${PROTECTION_INFO[key][0]} ${value ? "activé" : "désactivé"}`).catch(() => (e.target.checked = !value));
  };
  const wlInput = h("input", { placeholder: "ID Discord du membre (ex : 123456789012345678)" });
  const wordInput = h("input", { placeholder: "Mot à bloquer" });
  return [
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Protections"),
      Object.entries(PROTECTION_INFO).map(([key, [name, desc]]) =>
        h("div", { class: "setting" }, h("div", {}, h("div", {}, name), h("div", { class: "desc" }, desc)), toggle(g.protections[key], setProt(key)))
      )
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Liste blanche"),
      h("p", { class: "muted" }, "Ces membres ne sont pas touchés par les protections (le propriétaire l'est toujours)."),
      h(
        "form",
        {
          class: "row",
          onsubmit: async (e) => {
            e.preventDefault();
            await act(e.submitter, () => api(`/api/guilds/${g.id}/whitelist`, { action: "add", userId: wlInput.value }), "Membre ajouté ✅");
            reload();
          },
        },
        h("div", { class: "grow" }, wlInput),
        h("button", { class: "btn primary", type: "submit" }, "Ajouter")
      ),
      h(
        "div",
        { class: "chips" },
        g.whitelist.length ? g.whitelist.map((u) =>
          h("span", { class: "chip" }, u.avatar ? h("img", { class: "avatar sm tiny", src: u.avatar, alt: "" }) : null, u.name,
            h("button", { title: "Retirer", onclick: async () => { await act(null, () => api(`/api/guilds/${g.id}/whitelist`, { action: "remove", userId: u.id }), "Retiré"); reload(); } }, "×"))
        ) : h("span", { class: "muted" }, "Personne pour l'instant.")
      )
    ),
    h(
      "div",
      { class: "card" },
      h("h2", {}, "Mots interdits en plus"),
      h("p", { class: "muted" }, "L'anti-insulte a déjà sa propre liste. Ajoute ici les mots en plus à bloquer sur ce serveur."),
      h(
        "form",
        {
          class: "row",
          onsubmit: async (e) => {
            e.preventDefault();
            await act(e.submitter, () => api(`/api/guilds/${g.id}/insults`, { action: "add", word: wordInput.value }), "Mot ajouté ✅");
            reload();
          },
        },
        h("div", { class: "grow" }, wordInput),
        h("button", { class: "btn primary", type: "submit" }, "Ajouter")
      ),
      h(
        "div",
        { class: "chips" },
        g.insultWords.length ? g.insultWords.map((w) =>
          h("span", { class: "chip" }, w, h("button", { title: "Retirer", onclick: async () => { await act(null, () => api(`/api/guilds/${g.id}/insults`, { action: "remove", word: w }), "Retiré"); reload(); } }, "×"))
        ) : h("span", { class: "muted" }, "Aucun mot ajouté.")
      )
    ),
  ];
}

function tabLogs(g) {
  return h(
    "div",
    { class: "card" },
    h("h2", {}, "Salons de logs"),
    h("p", { class: "muted" }, "Choisis où le bot envoie chaque type de logs. « Général » reçoit tout."),
    g.logTypes.map((t) => {
      const sel = channelSelect(g.channels, g.logChannels[t.id]);
      sel.addEventListener("change", () => act(null, () => api(`/api/guilds/${g.id}/logs`, { type: t.id, channelId: sel.value || null })));
      return h("div", { class: "setting" }, h("div", {}, h("div", {}, `${t.emoji} ${t.label}`), h("div", { class: "desc" }, t.desc)), h("div", { class: "select-w" }, sel));
    })
  );
}

function tabWelcome(g, reload) {
  const card = (type, title) => {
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
      h("div", { class: "setting pt0" }, h("h2", { class: "m0" }, title), h("label", { class: "switch" }, enabled, h("span"))),
      field("Salon", channel),
      field("Message", message, "Variables : {membre} (mention), {pseudo}, {nom}, {serveur}, {compte} (nombre de membres)"),
      h("div", { class: "setting" }, h("div", {}, "Image de bienvenue"), h("label", { class: "switch" }, image, h("span"))),
      h("div", { class: "row" }, h("div", { class: "grow" }, field("Titre de l'image", t)), h("div", { class: "grow" }, field("Sous-titre", sub)), field("Couleur", col)),
      h("button", { class: "btn primary", type: "submit" }, "Enregistrer")
    );
  };
  return [card("arrivee", "👋 Arrivées"), card("depart", "🚪 Départs")];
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
  return [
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
      h("div", { class: "setting pt0" }, h("h2", { class: "m0" }, "📈 Niveaux"), h("label", { class: "switch" }, enabled, h("span"))),
      field("Salon des annonces de niveau", channel),
      field("Message de passage de niveau", message, "Variables : {membre}, {niveau}"),
      field("Couleur de la carte de rang", col),
      h("p", { class: "help" }, `Récompenses de rôles configurées : ${Object.keys(L.rewards || {}).length} (à gérer avec /niveaux sur Discord).`),
      h("button", { class: "btn primary", type: "submit" }, "Enregistrer")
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
      h("div", { class: "setting" }, h("div", {}, h("div", {}, "Autoriser /voler"), h("div", { class: "desc" }, "Les membres peuvent se voler de l'argent.")), h("label", { class: "switch" }, rob, h("span"))),
      h("p", { class: "help" }, `Articles en boutique : ${(E.shop || []).length} (à gérer avec /eco sur Discord).`),
      h("button", { class: "btn primary", type: "submit" }, "Enregistrer")
    ),
  ];
}

function tabMessage(g) {
  const channel = channelSelect(g.channels, null, "— Choisir un salon —");
  const asEmbed = h("input", { type: "checkbox" });
  const title = h("input", { maxlength: 256, placeholder: "Titre (facultatif)" });
  const col = h("input", { type: "color", value: "#7c5cff" });
  const content = h("textarea", { maxlength: 2000, placeholder: "Ton message…", class: "tall" });
  const mentions = h("input", { type: "checkbox" });
  const embedFields = h("div", { class: "row hidden" }, h("div", { class: "grow" }, field("Titre de l'embed", title)), field("Couleur", col));
  asEmbed.addEventListener("change", () => embedFields.classList.toggle("hidden", !asEmbed.checked));
  return h(
    "form",
    {
      class: "card",
      onsubmit: async (e) => {
        e.preventDefault();
        await act(e.submitter, () =>
          api(`/api/guilds/${g.id}/send`, {
            channelId: channel.value,
            content: content.value,
            asEmbed: asEmbed.checked,
            title: title.value,
            color: col.value,
            allowMentions: mentions.checked,
          }), "Message envoyé ✅");
        content.value = "";
      },
    },
    h("h2", {}, "Envoyer un message avec le bot"),
    field("Salon", channel),
    h("div", { class: "setting" }, h("div", {}, "Envoyer en embed (encadré coloré)"), h("label", { class: "switch" }, asEmbed, h("span"))),
    embedFields,
    field("Message", content),
    h("div", { class: "setting" }, h("div", {}, h("div", {}, "Autoriser les mentions"), h("div", { class: "desc" }, "Sinon @everyone et les mentions ne notifient personne.")), h("label", { class: "switch" }, mentions, h("span"))),
    h("button", { class: "btn primary", type: "submit" }, "Envoyer")
  );
}

async function pagePresence() {
  const s = await refreshStatus();
  const p = s.presence || { status: "online", type: "regarde", text: "" };
  const status = h(
    "select",
    {},
    [["online", "🟢 En ligne"], ["idle", "🌙 Inactif"], ["dnd", "⛔ Ne pas déranger"], ["invisible", "⚫ Invisible"]].map(([v, l]) => h("option", { value: v, selected: v === p.status }, l))
  );
  const type = h(
    "select",
    {},
    [["regarde", "Regarde…"], ["joue", "Joue à…"], ["ecoute", "Écoute…"], ["participe", "Participe à…"], ["perso", "Statut personnalisé"]].map(([v, l]) => h("option", { value: v, selected: v === p.type }, l))
  );
  const text = h("input", { value: p.text, maxlength: 128, placeholder: "ex : /help" });
  view.replaceChildren(
    h("h1", {}, "Statut du bot"),
    h("p", { class: "muted" }, s.presence ? "Un statut fixe est actif." : "Le bot utilise son statut automatique (il change toutes les 20 secondes)."),
    h(
      "form",
      {
        class: "card",
        onsubmit: async (e) => {
          e.preventDefault();
          await act(e.submitter, () => api("/api/presence", { status: status.value, type: type.value, text: text.value }), "Statut mis à jour ✅");
          pagePresence();
        },
      },
      field("Statut", status),
      h("div", { class: "row" }, h("div", { class: "grow" }, field("Activité", type)), h("div", { class: "grow" }, field("Texte", text))),
      h(
        "div",
        { class: "actions" },
        h("button", { class: "btn primary", type: "submit" }, "Appliquer"),
        h("button", { class: "btn", type: "button", onclick: async (e) => { await act(e.target, () => api("/api/presence", { reset: true }), "Statut automatique rétabli"); pagePresence(); } }, "Revenir au statut automatique")
      ),
      h("p", { class: "help mt12 mb0" }, "Le statut fixe dure jusqu'au prochain redémarrage du bot.")
    )
  );
}

async function pageConsole() {
  const box = h("div", { class: "console" });
  let since = 0;
  let follow = true;
  box.addEventListener("scroll", () => (follow = box.scrollTop + box.clientHeight >= box.scrollHeight - 30));
  view.replaceChildren(
    h("div", { class: "section-title mt0" }, h("h1", { class: "m0" }, "Console"), h("button", { class: "btn small", onclick: () => box.replaceChildren() }, "Vider l'affichage")),
    h("p", { class: "muted" }, "Ce que le bot écrit dans sa console, en direct (500 dernières lignes)."),
    box
  );
  const poll = async () => {
    const { lines } = await api(`/api/logs?since=${since}`);
    for (const l of lines) {
      since = l.id;
      box.append(h("div", { class: l.level === "error" ? "error" : l.level === "warn" ? "warn" : "" }, h("span", { class: "t" }, new Date(l.t).toLocaleTimeString("fr-FR") + "  "), l.text));
    }
    while (box.childNodes.length > 1000) box.firstChild.remove();
    if (follow && lines.length) box.scrollTop = box.scrollHeight;
  };
  await poll();
  logsTimer = setInterval(() => poll().catch(() => {}), 2000);
}

/* ---------- Navigation ---------- */
async function router() {
  stopPolling();
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const page = parts[0] || "";
  const nav = { "": "dashboard", serveurs: "guilds", statut: "presence", console: "console" }[page] || "dashboard";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === nav));
  view.replaceChildren(h("p", { class: "muted" }, "Chargement…"));
  try {
    if (page === "serveurs" && parts[1]) await pageGuild(parts[1], parts[2]);
    else if (page === "serveurs") await pageGuilds();
    else if (page === "statut") await pagePresence();
    else if (page === "console") await pageConsole();
    else await pageDashboard();
  } catch (e) {
    view.replaceChildren(h("div", { class: "card" }, h("h2", {}, "Oups"), h("p", { class: "error" }, e.message)));
  }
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
