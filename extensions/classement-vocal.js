/*
 * /classementvocal : top 10 des membres qui ont passé le plus de temps en vocal cette semaine.
 *
 * Même fonctionnement et même image que /classementmessage, avec le temps en vocal
 * à la place du nombre de messages. La semaine va du lundi au lundi (heure de Paris).
 *
 * Données : data/weekly-voice.json → { guildId: { week: "AAAA-MM-JJ", ms: { userId: millisecondes } } }
 */
const fs = require("fs");
const path = require("path");

const TEMPLATE = path.join(__dirname, "assets", "classement-vocal.jpg");
const TITLE = "CLASSEMENT VOCAL";

// Positions sur l'image (1122 × 1402), identiques au classement des messages
const PODIUM = [
  { cx: 559.5, cy: 549.5, r: 98, banner: { x: 437, w: 247, cy: 677 } }, // 1er (or, milieu)
  { cx: 252.5, cy: 560.5, r: 86, banner: { x: 141, w: 227, cy: 677 } }, // 2e (argent, gauche)
  { cx: 867, cy: 560.5, r: 86, banner: { x: 756, w: 223, cy: 677 } }, // 3e (bronze, droite)
];
const ROWS = [759, 841, 922.5, 1004, 1085.5, 1166.5, 1249];
const ROW_AVATAR = { cx: 187.5, r: 32 };
const ROW_TEXT = { left: 250, right: 965 };
const CREAM = "#ecdcc8";
const GOLD = "#e3b56a";
const METAL = ["#e9c27a", "#d6d6d6", "#d9a184"];

/** « 45 min », « 3 h », « 12 h 05 min ». */
function formatVoice(ms) {
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (!h) return `${m} min`;
  if (!m) return `${h.toLocaleString("fr-FR")} h`;
  return `${h.toLocaleString("fr-FR")} h ${String(m).padStart(2, "0")} min`;
}

const cleanName = (s) =>
  (s || "").normalize("NFKC").replace(/[^\p{L}\p{N}\p{P}\p{Zs}+=<>^`|~$]/gu, "").replace(/\s+/g, " ").trim() || "Membre";

function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

/** Télécharge la photo de profil (2 essais). Renvoie null si elle reste introuvable. */
async function fetchAvatar(loadImage, urls) {
  for (const url of urls.filter(Boolean)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await loadImage(Buffer.from(await res.arrayBuffer()));
      } catch {}
    }
  }
  return null;
}

function drawAvatar(ctx, img, cx, cy, r, fallbackText) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    ctx.fillStyle = "#3a2e28";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = CREAM;
    ctx.font = `${Math.round(r * 0.9)}px Lora`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(fallbackText, cx, cy + 2);
  }
  ctx.restore();
}

module.exports = function classementVocal({ client, discord, canvas, weeklyboard, dataDir }) {
  const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, Events } = discord;
  const FILE = path.join(dataDir, "weekly-voice.json");

  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  let dirty = false;
  function flush() {
    if (!dirty) return;
    dirty = false;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  }
  setInterval(flush, 30000).unref();

  const weekOf = () => weeklyboard.weekOf();
  function bucket(guildId) {
    const week = weekOf().key;
    if (data[guildId]?.week !== week) data[guildId] = { week, ms: {} };
    return data[guildId];
  }

  /* ---------- Suivi du temps en vocal ----------
   * Toutes les minutes, le temps passé depuis le dernier passage est ajouté à la semaine en cours :
   * une session à cheval sur deux semaines est bien partagée, et un plantage ne fait perdre qu'une minute. */
  const sessions = new Map(); // "guildId:userId" → horodatage du dernier comptage
  const counts = (state) => !!state?.channelId && state.channelId !== state.guild.afkChannelId && !state.member?.user.bot;

  function credit(key, now = Date.now()) {
    const last = sessions.get(key);
    if (last === undefined) return;
    const [guildId, userId] = key.split(":");
    const add = Math.max(0, now - last);
    if (add) {
      const b = bucket(guildId);
      b.ms[userId] = (b.ms[userId] || 0) + add;
      dirty = true;
    }
    sessions.set(key, now);
  }
  function stopAll() {
    const now = Date.now();
    for (const key of [...sessions.keys()]) credit(key, now);
    sessions.clear();
  }
  function scan() {
    const now = Date.now();
    for (const guild of client.guilds.cache.values()) {
      for (const state of guild.voiceStates.cache.values()) {
        const key = `${guild.id}:${state.id}`;
        if (counts(state) && !sessions.has(key)) sessions.set(key, now);
      }
    }
  }

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const state = newState ?? oldState;
    const key = `${state.guild.id}:${state.id}`;
    const wasIn = sessions.has(key);
    const isIn = counts(newState);
    if (wasIn) credit(key);
    if (wasIn && !isIn) sessions.delete(key);
    if (!wasIn && isIn) sessions.set(key, Date.now());
  });
  // Au démarrage (et après une remise en ligne) : compter ceux qui sont déjà en vocal
  client.on(Events.ClientReady, scan);
  setInterval(() => {
    if (!client.isReady()) return stopAll(); // bot hors ligne : on ne compte plus
    for (const key of [...sessions.keys()]) credit(key);
  }, 60000).unref();
  // Enregistrer avant l'arrêt du bot
  process.on("exit", () => {
    try {
      stopAll();
      flush();
    } catch {}
  });

  function top(guildId, n = 10) {
    const now = Date.now();
    for (const key of sessions.keys()) if (key.startsWith(`${guildId}:`)) credit(key, now);
    return Object.entries(bucket(guildId).ms)
      .filter(([, ms]) => ms >= 60000)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([id, ms]) => ({ id, ms }));
  }

  /* ---------- Image ---------- */
  let templateImage = null;
  async function render(guild) {
    const lib = canvas?.get?.();
    if (!lib) return null;
    const { createCanvas, loadImage } = lib;
    templateImage ??= await loadImage(fs.readFileSync(TEMPLATE));
    const W = templateImage.width;
    const H = templateImage.height;
    const cv = createCanvas(W, H);
    const ctx = cv.getContext("2d");
    ctx.drawImage(templateImage, 0, 0);
    const week = weekOf();
    const list = top(guild.id, 10);

    // Efface le texte du modèle en étirant les bords de la zone
    const wipe = (x0, x1, y, h, srcL, srcR) => {
      const mid = (x0 + x1) / 2;
      ctx.drawImage(templateImage, srcL, y, 4, h, x0, y, mid - x0 + 1, h);
      ctx.drawImage(templateImage, srcR, y, 4, h, mid, y, x1 - mid, h);
    };
    wipe(232, 890, 334, 82, 230, 888);
    wipe(462, 662, 1316, 34, 456, 664);

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#e8d3bd";
    let size = 44;
    ctx.font = `700 ${size}px Cinzel`;
    while (ctx.measureText(TITLE).width > 630 && size > 20) ctx.font = `700 ${--size}px Cinzel`;
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 6;
    ctx.fillText(TITLE, 561, 373);
    ctx.shadowBlur = 0;
    ctx.textBaseline = "middle";
    ctx.fillStyle = CREAM;
    ctx.font = "22px Lora";
    ctx.fillText(week.label, 561, 399);
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date())
        .map((x) => [x.type, x.value])
    );
    ctx.font = "17px LoraItalic";
    ctx.fillText(`Mis à jour à ${p.hour}h${p.minute}`, 561, 1333);

    if (!list.length) {
      ctx.font = "24px LoraItalic";
      ctx.fillText("Personne n’est encore classé cette semaine.", 584, 755);
    }

    const members = await Promise.all(list.map((e) => guild.members.fetch(e.id).catch(() => null)));
    const users = await Promise.all(list.map((e, i) => members[i]?.user ?? guild.client.users.fetch(e.id).catch(() => null)));
    const avatars = await Promise.all(
      users.map((u, i) => {
        if (!u) return null;
        const opts = { extension: "png", size: 256, forceStatic: true };
        // Photo du serveur si le membre en a une, sinon sa photo Discord, sinon l'avatar par défaut
        return fetchAvatar(loadImage, [members[i]?.avatar ? members[i].displayAvatarURL(opts) : null, u.displayAvatarURL(opts), u.defaultAvatarURL]);
      })
    );
    const nameOf = (i) => cleanName(members[i]?.displayName ?? users[i]?.globalName ?? users[i]?.username ?? "Ancien membre");

    for (let i = 0; i < Math.min(3, list.length); i++) {
      const pod = PODIUM[i];
      drawAvatar(ctx, avatars[i], pod.cx, pod.cy, pod.r, nameOf(i)[0]?.toUpperCase() ?? "?");
      const b = pod.banner;
      ctx.textAlign = "center";
      ctx.fillStyle = METAL[i];
      ctx.font = "600 19px Lora";
      ctx.fillText(fit(ctx, nameOf(i), b.w - 34), b.x + b.w / 2, b.cy - 10);
      ctx.fillStyle = CREAM;
      ctx.font = "14px LoraItalic";
      ctx.fillText(formatVoice(list[i].ms), b.x + b.w / 2, b.cy + 12);
    }
    for (let i = 3; i < list.length; i++) {
      const cy = ROWS[i - 3];
      drawAvatar(ctx, avatars[i], ROW_AVATAR.cx, cy, ROW_AVATAR.r, nameOf(i)[0]?.toUpperCase() ?? "?");
      ctx.textAlign = "left";
      ctx.fillStyle = GOLD;
      ctx.font = "600 24px Lora";
      const rank = `#${i + 1}`;
      ctx.fillText(rank, ROW_TEXT.left, cy + 1);
      const nameX = ROW_TEXT.left + ctx.measureText(rank).width + 16;
      ctx.font = "22px LoraItalic";
      const time = formatVoice(list[i].ms);
      const timeW = ctx.measureText(time).width;
      ctx.textAlign = "right";
      ctx.fillStyle = CREAM;
      ctx.fillText(time, ROW_TEXT.right, cy + 1);
      ctx.textAlign = "left";
      ctx.font = "24px Lora";
      ctx.fillText(fit(ctx, nameOf(i), ROW_TEXT.right - timeW - 30 - nameX), nameX, cy + 1);
    }
    return cv.encode("jpeg", 90);
  }

  /* ---------- Commande ---------- */
  const definition = new SlashCommandBuilder()
    .setName("classementvocal")
    .setDescription("Top 10 des membres qui ont passé le plus de temps en vocal cette semaine")
    .setDMPermission(false)
    .toJSON();

  async function handle(interaction) {
    await interaction.deferReply();
    const guild = interaction.guild;
    const buffer = await render(guild).catch((err) => {
      console.error("Classement vocal :", err);
      return null;
    });
    if (buffer) return interaction.editReply({ files: [new AttachmentBuilder(buffer, { name: "classement-vocal.jpg" })] });
    // Sans la bibliothèque d'images : même classement en texte
    const list = top(guild.id, 10);
    const medals = ["🥇", "🥈", "🥉"];
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(14923114)
          .setTitle("🎙️ Classement vocal")
          .setDescription(list.map((e, i) => `${medals[i] ?? `**#${i + 1}**`} <@${e.id}> — ${formatVoice(e.ms)}`).join("\n") || "Personne n’est encore classé cette semaine.")
          .setFooter({ text: weekOf().label }),
      ],
      allowedMentions: { parse: [] },
    });
  }

  return {
    definitions: [definition],
    handles: (name) => name === "classementvocal",
    handle,
    flush: () => {
      for (const key of sessions.keys()) credit(key);
      flush();
    },
    helpCategory: "infos",
    helpAfter: "classementmessage",
    // Pour le panneau web et les tests
    render,
    top,
    formatVoice,
  };
};
module.exports.formatVoice = formatVoice;
