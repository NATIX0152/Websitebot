/*
 * Absences du staff : un tableau de la semaine (lundi → dimanche) posté dans un salon choisi.
 * Chaque membre du staff est « Présent » chaque jour, sauf s'il a signalé une absence.
 * Le tableau est une image aux couleurs d'une photo de profil (par défaut celle du propriétaire
 * du serveur), mise à jour à chaque absence et chaque jour.
 *
 *   /absence config salon:#absences role:@Staff [photo:@membre]    régler (admin)
 *   /absence ajouter debut:lundi [fin:mercredi] [raison] [membre]  signaler une absence
 *        dates : lundi…dimanche, aujourd'hui, demain, 24/12, 24/12/2026
 *   /absence retirer [date]        retirer ses absences (ou celle qui couvre cette date)
 *   /absence voir                  les absences de la semaine
 *
 * Données : data/absences.json → { guildId: { channelId, roleId, themeUserId, messageId, absences: [
 *            { id, userId, from: "AAAA-MM-JJ", to: "AAAA-MM-JJ", reason, by, createdAt } ] } }
 */
const fs = require("fs");
const path = require("path");

const TZ = "Europe/Paris";
const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const DAY_KEYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const MAX_ROWS = 25;

/* ------------------------------------------------------------ dates (jour de Paris, « AAAA-MM-JJ ») */
const PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const todayStr = (now = Date.now()) => PARIS.format(new Date(now));
const toDate = (s) => new Date(`${s}T12:00:00Z`);
const toStr = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toStr(d);
};
const weekdayIndex = (s) => (toDate(s).getUTCDay() + 6) % 7; // 0 = lundi
const mondayOf = (s) => addDays(s, -weekdayIndex(s));
const frDate = (s, withYear = false) => {
  const [y, m, d] = s.split("-");
  return `${d}/${m}${withYear ? `/${y}` : ""}`;
};
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const longDate = (s) => {
  const [, m, d] = s.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
};

/** « lundi », « demain », « 24/12 », « 24/12/2026 » → « AAAA-MM-JJ » (null si incompris). */
function parseDay(text, today = todayStr()) {
  const t = String(text || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (!t) return null;
  if (["aujourd'hui", "aujourdhui", "auj", "ajd"].includes(t)) return today;
  if (t === "demain") return addDays(today, 1);
  if (t === "apres-demain" || t === "apres demain") return addDays(today, 2);
  const i = DAY_KEYS.indexOf(t);
  if (i >= 0) {
    // Ce jour-là cette semaine ; s'il est déjà passé, celui de la semaine prochaine
    const d = addDays(mondayOf(today), i);
    return d < today ? addDays(d, 7) : d;
  }
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (m) {
    const [, dd, mm, yy] = m;
    let year = yy ? Number(yy.length === 2 ? `20${yy}` : yy) : Number(today.slice(0, 4));
    const s = `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    if (toStr(toDate(s)) !== s) return null; // 31/02…
    // Sans année et déjà passée de plus d'un mois : l'année prochaine (ex. 05/01 tapé en décembre)
    if (!yy && s < addDays(today, -31)) return `${year + 1}${s.slice(4)}`;
    return s;
  }
  return null;
}

module.exports = function absences({ client, discord, canvas, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "absences.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  };
  const cfg = (guildId) => (data[guildId] ??= { channelId: null, roleId: null, themeUserId: null, messageId: null, absences: [] });

  /* ------------------------------------------------------------ staff */
  function isStaff(member, c) {
    if (!member) return false;
    if (member.id === member.guild.ownerId) return true;
    if (c.roleId) return member.roles.cache.has(c.roleId);
    return member.permissions.has(PermissionFlagsBits.ManageMessages);
  }
  async function staffOf(guild) {
    const c = cfg(guild.id);
    await Promise.race([guild.members.fetch(), new Promise((r) => setTimeout(r, 15000))]).catch(() => {});
    const role = c.roleId && guild.roles.cache.get(c.roleId);
    const list = role ? [...role.members.values()] : guild.members.cache.filter((m) => !m.user.bot && m.permissions.has(PermissionFlagsBits.ManageMessages)).map((m) => m);
    return list.filter((m) => !m.user.bot).sort((a, b) => b.roles.highest.position - a.roles.highest.position || a.displayName.localeCompare(b.displayName, "fr"));
  }

  /* ------------------------------------------------------------ semaine */
  function weekOf(guildId, monday = mondayOf(todayStr())) {
    const c = cfg(guildId);
    const days = DAYS.map((_, i) => addDays(monday, i));
    const sunday = days[6];
    const absences = c.absences.filter((a) => a.to >= monday && a.from <= sunday);
    const absentOn = (userId, day) => absences.find((a) => a.userId === userId && a.from <= day && a.to >= day) || null;
    return { monday, sunday, days, absences, absentOn };
  }
  /** Les absences en cours ou à venir (pour /absence voir et le site). */
  const upcoming = (guildId) => cfg(guildId).absences.filter((a) => a.to >= todayStr()).sort((a, b) => a.from.localeCompare(b.from));

  /* ------------------------------------------------------------ image */
  const clean = (t) => String(t || "").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
  function fit(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    return `${t}…`;
  }
  async function fetchImage(loadImage, url) {
    if (!url) return null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      return await loadImage(Buffer.from(await res.arrayBuffer()));
    } catch {
      return null;
    }
  }
  const hex = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  /** Couleurs tirées de la photo : fond sombre teinté + couleur vive dominante. */
  function paletteOf(createCanvas, img) {
    const fallback = { accent: [124, 92, 255], base: [124, 92, 255] };
    if (!img) return fallback;
    const c = createCanvas(32, 32);
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0, 32, 32);
    const px = x.getImageData(0, 0, 32, 32).data;
    let sum = [0, 0, 0];
    let n = 0;
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const rgb = [px[i], px[i + 1], px[i + 2]];
      sum = sum.map((v, k) => v + rgb[k]);
      n++;
      const max = Math.max(...rgb);
      const min = Math.min(...rgb);
      const sat = max ? (max - min) / max : 0;
      const score = sat * (max / 255) * (max > 60 ? 1 : 0.2);
      if (score > bestScore) {
        bestScore = score;
        best = rgb;
      }
    }
    if (!n) return fallback;
    const avg = sum.map((v) => v / n);
    // Photo terne ou sombre : on éclaircit et on ravive la couleur pour qu'elle reste lisible sur le fond
    let accent = bestScore > 0.12 ? best : mix(avg, [255, 255, 255], 0.35);
    const max = Math.max(...accent);
    if (max > 0 && max < 210) accent = accent.map((v) => (v * 210) / max);
    const lum = (rgb) => (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    for (let i = 0; i < 5 && lum(accent) < 0.45; i++) accent = mix(accent, [255, 255, 255], 0.25);
    return { accent, base: avg };
  }

  async function renderBoard(guild) {
    const lib = canvas?.get?.();
    if (!lib) return null;
    const { createCanvas, loadImage } = lib;
    const c = cfg(guild.id);
    const week = weekOf(guild.id);
    const today = todayStr();
    const staff = await staffOf(guild);
    const rows = staff.slice(0, MAX_ROWS);
    const themeUser = c.themeUserId ? await client.users.fetch(c.themeUserId).catch(() => null) : await client.users.fetch(guild.ownerId).catch(() => null);
    const themeImg = await fetchImage(loadImage, themeUser?.displayAvatarURL({ size: 256, extension: "png" }));
    const pal = paletteOf(createCanvas, themeImg);
    const bg = hex(mix(pal.base, [10, 10, 14], 0.86));
    const panel = hex(mix(pal.base, [24, 24, 30], 0.82));
    const line = hex(mix(pal.base, [60, 60, 70], 0.7));
    const accent = hex(pal.accent);

    const PAD = 36;
    const NAME_W = 300;
    const CELL_W = 134;
    const ROW_H = 58;
    const HEAD_H = 150;
    const W = PAD * 2 + NAME_W + CELL_W * 7;
    const tableTop = HEAD_H + 20;
    const extra = staff.length > rows.length ? 40 : 0;
    const H = tableTop + 54 + Math.max(rows.length, 1) * ROW_H + extra + PAD;
    const cv = createCanvas(W, H);
    const ctx = cv.getContext("2d");
    ctx.textBaseline = "middle";

    // Fond
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, 32);
    ctx.fill();
    const glow = ctx.createLinearGradient(0, 0, W, HEAD_H);
    glow.addColorStop(0, `${accent}55`);
    glow.addColorStop(1, `${accent}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.roundRect(0, 0, W, HEAD_H + 20, [32, 32, 0, 0]);
    ctx.fill();

    // En-tête : photo + titre + semaine
    const R = 46;
    const cx = PAD + R;
    const cy = 24 + R + 8;
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    if (themeImg) ctx.drawImage(themeImg, cx - R, cy - R, R * 2, R * 2);
    else {
      ctx.fillStyle = panel;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    }
    ctx.restore();
    ctx.fillStyle = "#f2f3f5";
    ctx.font = "44px PoppinsBold";
    ctx.fillText("Absences du staff", cx + R + 26, cy - 16);
    ctx.fillStyle = "#c9cdd3";
    ctx.font = "26px PoppinsMedium";
    ctx.fillText(fit(ctx, `Semaine du ${longDate(week.monday)} au ${longDate(week.sunday)} · ${clean(guild.name)}`, W - (cx + R + 26) - PAD), cx + R + 26, cy + 26);

    // Tableau
    const x0 = PAD;
    ctx.fillStyle = panel;
    ctx.beginPath();
    ctx.roundRect(x0, tableTop, W - PAD * 2, H - tableTop - PAD, 22);
    ctx.fill();
    // En-tête des jours
    for (let i = 0; i < 7; i++) {
      const x = x0 + NAME_W + i * CELL_W;
      const isToday = week.days[i] === today;
      if (isToday) {
        ctx.fillStyle = `${accent}33`;
        ctx.beginPath();
        ctx.roundRect(x + 4, tableTop + 6, CELL_W - 8, H - tableTop - PAD - 12, 16);
        ctx.fill();
      }
      ctx.textAlign = "center";
      ctx.fillStyle = isToday ? accent : "#f2f3f5";
      ctx.font = "21px PoppinsBold";
      ctx.fillText(fit(ctx, DAYS[i], CELL_W - 12), x + CELL_W / 2, tableTop + 22);
      ctx.fillStyle = "#9aa0a8";
      ctx.font = "17px PoppinsMedium";
      ctx.fillText(frDate(week.days[i]), x + CELL_W / 2, tableTop + 42);
    }
    ctx.textAlign = "left";
    ctx.fillStyle = "#9aa0a8";
    ctx.font = "20px PoppinsBold";
    ctx.fillText("Staff", x0 + 22, tableTop + 30);

    if (!rows.length) {
      ctx.fillStyle = "#c9cdd3";
      ctx.font = "22px PoppinsMedium";
      ctx.fillText("Aucun membre du staff trouvé (règle le rôle avec /absence config).", x0 + 22, tableTop + 54 + ROW_H / 2);
    }
    // Lignes
    const avatars = await Promise.all(rows.map((m) => fetchImage(loadImage, m.displayAvatarURL({ size: 64, extension: "png" }))));
    rows.forEach((m, r) => {
      const y = tableTop + 54 + r * ROW_H;
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0 + 14, y);
      ctx.lineTo(W - PAD - 14, y);
      ctx.stroke();
      // Avatar + nom
      const ax = x0 + 22 + 18;
      const ay = y + ROW_H / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(ax, ay, 18, 0, Math.PI * 2);
      ctx.clip();
      if (avatars[r]) ctx.drawImage(avatars[r], ax - 18, ay - 18, 36, 36);
      else {
        ctx.fillStyle = accent;
        ctx.fillRect(ax - 18, ay - 18, 36, 36);
      }
      ctx.restore();
      ctx.fillStyle = "#f2f3f5";
      ctx.font = "22px PoppinsMedium";
      ctx.fillText(fit(ctx, clean(m.displayName) || m.user.username, NAME_W - 80), ax + 30, ay);
      // Jours
      for (let i = 0; i < 7; i++) {
        const absent = week.absentOn(m.id, week.days[i]);
        const x = x0 + NAME_W + i * CELL_W;
        const bx = x + 10;
        const by = y + 10;
        const bw = CELL_W - 20;
        const bh = ROW_H - 20;
        ctx.fillStyle = absent ? "rgba(237,66,69,.22)" : "rgba(46,204,113,.18)";
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 12);
        ctx.fill();
        ctx.fillStyle = absent ? "#ff6b6e" : "#3ddc84";
        ctx.font = "18px PoppinsBold";
        ctx.textAlign = "center";
        ctx.fillText(absent ? "Absent" : "Présent", bx + bw / 2, by + bh / 2 + 1);
        ctx.textAlign = "left";
      }
    });
    if (extra) {
      ctx.fillStyle = "#9aa0a8";
      ctx.font = "20px PoppinsMedium";
      ctx.fillText(`+ ${staff.length - rows.length} autres membres du staff`, x0 + 22, tableTop + 54 + rows.length * ROW_H + 22);
    }
    return cv.toBuffer("image/png");
  }

  /* ------------------------------------------------------------ message du salon */
  function embedOf(guild) {
    const week = weekOf(guild.id);
    const lines = week.absences
      .sort((a, b) => a.from.localeCompare(b.from))
      .map((a) => `• <@${a.userId}> — ${a.from === a.to ? `le ${DAYS[weekdayIndex(a.from)].toLowerCase()} ${frDate(a.from)}` : `du ${frDate(a.from)} au ${frDate(a.to)}`}${a.reason ? ` · *${a.reason}*` : ""}`);
    return new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("🗓️ Absences du staff")
      .setDescription(
        `${lines.length ? lines.join("\n").slice(0, 3500) : "Aucune absence cette semaine : tout le monde est présent ✅"}\n\n` +
          "-# Signale une absence avec **/absence ajouter** · sans absence signalée, tu es compté présent."
      )
      .setImage("attachment://absences.png")
      .setFooter({ text: "Mis à jour" })
      .setTimestamp();
  }
  const busy = new Map();
  async function refreshBoard(guild) {
    const c = cfg(guild.id);
    if (!c.channelId) return null;
    // Une seule mise à jour à la fois par serveur (la suivante reprend l'état le plus récent)
    const prev = busy.get(guild.id) || Promise.resolve();
    const run = prev.then(async () => {
      const channel = guild.channels.cache.get(c.channelId);
      if (!channel?.isTextBased?.()) return null;
      const png = await renderBoard(guild);
      const payload = { embeds: [embedOf(guild)], files: png ? [new AttachmentBuilder(png, { name: "absences.png" })] : [], allowedMentions: { parse: [] } };
      const old = c.messageId && (await channel.messages.fetch(c.messageId).catch(() => null));
      if (old) {
        await old.edit({ ...payload, attachments: [] });
        return old;
      }
      const msg = await channel.send(payload);
      c.messageId = msg.id;
      save();
      return msg;
    });
    busy.set(guild.id, run.catch(() => {}));
    return run;
  }

  // Changement de jour (aujourd'hui surligné) et de semaine : on redessine, et on oublie les vieilles absences
  let lastDay = todayStr();
  const tick = setInterval(() => {
    const t = todayStr();
    if (t === lastDay) return;
    lastDay = t;
    for (const [guildId, c] of Object.entries(data)) {
      const before = c.absences.length;
      c.absences = c.absences.filter((a) => a.to >= addDays(t, -60));
      if (c.absences.length !== before) save();
      const guild = client.guilds.cache.get(guildId);
      if (guild && c.channelId) refreshBoard(guild).catch(() => {});
    }
  }, 5 * 60e3);
  tick.unref?.();
  const onReady = () => {
    for (const [guildId, c] of Object.entries(data)) {
      const guild = client.guilds.cache.get(guildId);
      if (guild && c.channelId) refreshBoard(guild).catch(() => {});
    }
  };
  if (client.isReady?.()) setTimeout(onReady, 5000);
  else client.once(Events.ClientReady, () => setTimeout(onReady, 5000));

  /* ------------------------------------------------------------ actions */
  function configure(guild, { channelId, roleId, themeUserId } = {}) {
    const c = cfg(guild.id);
    if (channelId !== undefined) {
      const ch = channelId && guild.channels.cache.get(channelId);
      if (channelId && !ch?.isTextBased?.()) throw new Error("Salon introuvable.");
      if (c.channelId !== (channelId || null)) c.messageId = null;
      c.channelId = channelId || null;
    }
    if (roleId !== undefined) {
      if (roleId && !guild.roles.cache.has(roleId)) throw new Error("Rôle introuvable.");
      c.roleId = roleId || null;
    }
    if (themeUserId !== undefined) c.themeUserId = themeUserId || null;
    save();
    return status(guild);
  }
  function addAbsence(guild, { userId, from, to, reason, by }) {
    const c = cfg(guild.id);
    const today = todayStr();
    const f = parseDay(from, today);
    const t = to ? parseDay(to, today) : f;
    if (!f) throw new Error(`Date de début incomprise : « ${from} ». Exemples : lundi, demain, 24/12.`);
    if (!t) throw new Error(`Date de fin incomprise : « ${to} ». Exemples : mercredi, 26/12.`);
    let [a, b] = [f, t];
    // « vendredi → lundi » : le lundi d'après
    if (b < a && to && DAY_KEYS.includes(String(to).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim())) b = addDays(b, 7);
    if (b < a) throw new Error("La fin est avant le début.");
    if (b < today) throw new Error("Cette absence est déjà passée.");
    if ((toDate(b) - toDate(a)) / 864e5 > 90) throw new Error("90 jours maximum.");
    const abs = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), userId, from: a, to: b, reason: String(reason || "").trim().slice(0, 120) || null, by: by || userId, createdAt: Date.now() };
    c.absences.push(abs);
    save();
    logger?.log(guild, { category: "general", title: "Absence signalée", description: `<@${userId}> absent ${a === b ? `le ${frDate(a, true)}` : `du ${frDate(a, true)} au ${frDate(b, true)}`}${abs.reason ? ` · ${abs.reason}` : ""}${by && by !== userId ? ` (ajoutée par <@${by}>)` : ""}` });
    refreshBoard(guild).catch(() => {});
    return abs;
  }
  function removeAbsence(guild, { id, userId, date }) {
    const c = cfg(guild.id);
    const before = c.absences.length;
    if (id) c.absences = c.absences.filter((a) => a.id !== id);
    else {
      const d = date ? parseDay(date) : null;
      if (date && !d) throw new Error(`Date incomprise : « ${date} ».`);
      const today = todayStr();
      c.absences = c.absences.filter((a) => !(a.userId === userId && a.to >= today && (!d || (a.from <= d && a.to >= d))));
    }
    const removed = before - c.absences.length;
    if (removed) {
      save();
      refreshBoard(guild).catch(() => {});
    }
    return removed;
  }
  function status(guild) {
    const c = cfg(guild.id);
    const week = weekOf(guild.id);
    return {
      channelId: c.channelId,
      roleId: c.roleId,
      themeUserId: c.themeUserId,
      messageId: c.messageId,
      monday: week.monday,
      days: week.days,
      today: todayStr(),
      absences: upcoming(guild.id),
    };
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("absence")
    .setDescription("Absences du staff : tableau de la semaine")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("ajouter")
        .setDescription("Signaler une absence (staff)")
        .addStringOption((o) => o.setName("debut").setDescription("Premier jour : lundi, demain, 24/12…").setRequired(true).setMaxLength(20))
        .addStringOption((o) => o.setName("fin").setDescription("Dernier jour (par défaut : le même)").setMaxLength(20))
        .addStringOption((o) => o.setName("raison").setDescription("Pourquoi (facultatif)").setMaxLength(120))
        .addUserOption((o) => o.setName("membre").setDescription("Pour un autre membre du staff (admins)"))
    )
    .addSubcommand((s) =>
      s
        .setName("retirer")
        .setDescription("Retirer ses absences à venir (ou celle d'une date)")
        .addStringOption((o) => o.setName("date").setDescription("Seulement l'absence qui couvre ce jour").setMaxLength(20))
        .addUserOption((o) => o.setName("membre").setDescription("Pour un autre membre du staff (admins)"))
    )
    .addSubcommand((s) => s.setName("voir").setDescription("Les absences en cours et à venir"))
    .addSubcommand((s) =>
      s
        .setName("config")
        .setDescription("Régler le salon du tableau et le rôle staff (admin)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon où afficher le tableau").addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addRoleOption((o) => o.setName("role").setDescription("Rôle du staff (par défaut : ceux qui peuvent gérer les messages)"))
        .addUserOption((o) => o.setName("photo").setDescription("Photo de profil dont le tableau prend les couleurs (par défaut : le propriétaire)"))
    );

  async function handle(interaction) {
    const guild = interaction.guild;
    const c = cfg(guild.id);
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
    const admin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || interaction.user.id === guild.ownerId;
    try {
      if (sub === "config") {
        if (!admin) return reply("❌ Réservé aux administrateurs.");
        configure(guild, { channelId: interaction.options.getChannel("salon", true).id, roleId: interaction.options.getRole("role")?.id ?? undefined, themeUserId: interaction.options.getUser("photo")?.id ?? undefined });
        await interaction.deferReply({ ephemeral: true });
        await refreshBoard(guild);
        return interaction.editReply(`✅ Tableau des absences dans <#${c.channelId}>${c.roleId ? `, pour le rôle <@&${c.roleId}>` : " (staff : ceux qui peuvent gérer les messages)"}.`);
      }
      if (sub === "voir") {
        const list = upcoming(guild.id);
        return reply(list.length ? list.map((a) => `• <@${a.userId}> — ${a.from === a.to ? frDate(a.from) : `${frDate(a.from)} → ${frDate(a.to)}`}${a.reason ? ` · ${a.reason}` : ""}`).join("\n").slice(0, 1900) : "Aucune absence prévue : tout le staff est présent ✅");
      }
      const other = interaction.options.getUser("membre");
      if (other && other.id !== interaction.user.id && !admin) return reply("❌ Seuls les administrateurs peuvent gérer l'absence de quelqu'un d'autre.");
      const userId = other?.id ?? interaction.user.id;
      const member = await guild.members.fetch(userId).catch(() => null);
      if (!isStaff(member, c)) return reply(other ? "❌ Ce membre ne fait pas partie du staff." : `❌ Seul le staff${c.roleId ? ` (<@&${c.roleId}>)` : ""} peut signaler une absence.`);
      if (!c.channelId) return reply("❌ Le tableau n'est pas encore réglé : un admin doit faire **/absence config**.");
      if (sub === "ajouter") {
        const a = addAbsence(guild, { userId, from: interaction.options.getString("debut", true), to: interaction.options.getString("fin"), reason: interaction.options.getString("raison"), by: interaction.user.id });
        return reply(`✅ Absence notée ${a.from === a.to ? `le **${DAYS[weekdayIndex(a.from)].toLowerCase()} ${frDate(a.from)}**` : `du **${frDate(a.from)}** au **${frDate(a.to)}**`}${other ? ` pour ${other}` : ""}. Le tableau de <#${c.channelId}> est mis à jour.`);
      }
      if (sub === "retirer") {
        const n = removeAbsence(guild, { userId, date: interaction.options.getString("date") ?? undefined });
        return reply(n ? `✅ ${n} absence${n > 1 ? "s" : ""} retirée${n > 1 ? "s" : ""}.` : "Aucune absence à venir à retirer.");
      }
    } catch (err) {
      if (interaction.deferred) return interaction.editReply(`❌ ${err.message}`).catch(() => {});
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "absence",
    handle,
    helpCategory: "gestion",
    absences: { status, configure, add: addAbsence, remove: removeAbsence, refresh: refreshBoard, render: renderBoard, staff: staffOf },
  };
};
module.exports.parseDay = parseDay;
