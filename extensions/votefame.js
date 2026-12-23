/*
 * Vote de fame : à intervalle régulier, le bot choisit un membre au hasard et poste sa « carte de
 * profil » (image dessinée comme un profil Discord : bannière, photo, pseudo, dates, rôles).
 * Les membres notent avec les réactions 1, 2, 5, 7 et 10 (un vote par personne).
 * À la fin du vote, le bot calcule la moyenne et dit si la personne a de la fame ou non.
 *
 *   /votefame config salon:#vote2fame intervalle:1h [actif]   (staff)
 *   /votefame maintenant [membre]                               lancer un vote tout de suite (staff)
 *   /votefame arreter                                           finir le vote en cours (staff)
 *   /votefame statut
 *
 * Emojis : le bot crée fame1, fame2, fame5, fame7, fame10 sur le serveur (s'il reste de la place,
 * sinon il utilise 1️⃣ 2️⃣ 5️⃣ 7️⃣ 🔟).
 * Données : data/votefame.json → { guildId: { enabled, channelId, intervalMin, nextAt, emojis, current, recent, history } }
 */
const fs = require("fs");
const path = require("path");

const NOTES = [1, 2, 5, 7, 10];
const FALLBACK = { 1: "1️⃣", 2: "2️⃣", 5: "5️⃣", 7: "7️⃣", 10: "🔟" };
const COLORS = { 1: "#ed4245", 2: "#f26b3a", 5: "#f0b232", 7: "#57c26e", 10: "#5865f2" };
const INTERVALS = [
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 heure"],
  [120, "2 heures"],
  [180, "3 heures"],
  [360, "6 heures"],
  [720, "12 heures"],
  [1440, "24 heures"],
];
/** Le tableau des notes : la moyenne → le verdict. */
function verdict(avg) {
  if (avg >= 9) return { fame: true, emoji: "👑", short: "légende", text: "est une **légende**, énormément de fame" };
  if (avg >= 7) return { fame: true, emoji: "🌟", short: "a de la fame", text: "**a de la fame**" };
  if (avg >= 5) return { fame: true, emoji: "✨", short: "un peu de fame", text: "a **un peu de fame**" };
  if (avg >= 3) return { fame: false, emoji: "😬", short: "pas vraiment de fame", text: "**n'a pas vraiment de fame**" };
  return { fame: false, emoji: "❌", short: "pas de fame", text: "**n'a pas de fame**" };
}
const intervalLabel = (m) => INTERVALS.find(([v]) => v === m)?.[1] ?? `${m} min`;

module.exports = function votefame({ client, discord, canvas, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ChannelType, AttachmentBuilder, Events } = discord;
  const FILE = path.join(dataDir, "votefame.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  const save = () => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
  };
  const cfg = (guildId) => (data[guildId] ??= { enabled: false, channelId: null, intervalMin: 60, nextAt: 0, emojis: {}, current: null, recent: [], history: [] });
  const busy = new Set();

  /* ------------------------------------------------------------ emojis */
  function noteImage(n) {
    const lib = canvas?.get?.();
    if (!lib) return null;
    const cv = lib.createCanvas(128, 128);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = COLORS[n];
    ctx.beginPath();
    ctx.roundRect(4, 4, 120, 120, 28);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `${n === 10 ? 64 : 80}px PoppinsBold`;
    ctx.fillText(String(n), 64, 70);
    return cv.toBuffer("image/png");
  }
  /** Les emojis de vote du serveur ({ note: texte de l'emoji }). Les crée s'il manque. */
  async function ensureEmojis(guild) {
    const c = cfg(guild.id);
    await guild.emojis.fetch().catch(() => {});
    const out = {};
    for (const n of NOTES) {
      let e = (c.emojis[n] && guild.emojis.cache.get(c.emojis[n])) || guild.emojis.cache.find((x) => x.name === `fame${n}`);
      if (!e && guild.members.me.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
        const img = noteImage(n);
        if (img) e = await guild.emojis.create({ attachment: img, name: `fame${n}`, reason: "Vote de fame" }).catch(() => null);
      }
      if (e) c.emojis[n] = e.id;
      else delete c.emojis[n];
      out[n] = e ? `<:${e.name}:${e.id}>` : FALLBACK[n];
    }
    save();
    return out;
  }
  /** Quelle note correspond à cette réaction ? */
  function noteOf(c, reaction) {
    const id = reaction.emoji.id;
    for (const n of NOTES) if ((id && c.emojis[n] === id) || (!id && reaction.emoji.name === FALLBACK[n])) return n;
    return null;
  }

  /* ------------------------------------------------------------ image */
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
  const fmtDate = (ms) => new Date(ms).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" });
  // La police du bot n'a pas les emojis : on les enlève des textes dessinés
  const clean = (t) => String(t || "").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
  function fit(ctx, text, max) {
    if (ctx.measureText(text).width <= max) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
    return `${t}…`;
  }

  /**
   * Badges publics du compte (ceux que Discord donne aux bots). Le boost du serveur est dessiné à part.
   * Nitro et les quêtes ne sont pas visibles par les bots.
   */
  const BADGES = [
    [1 << 0, "5e74e9b61934fc1f67c65515d1f7e60d"], // Staff Discord
    [1 << 1, "3f9748e53446a137a052f3454e2de41e"], // Partenaire
    [1 << 18, "fee1624003e2fee35cb398e125dc479b"], // Modérateur certifié
    [1 << 2, "bf01d1073931f921909045f3a39fd264"], // HypeSquad Events
    [1 << 6, "8a88d63823d8a71cd5e390baa45efa02"], // HypeSquad Bravery
    [1 << 7, "011940fd013da3f7fb926e4a1cd2e618"], // HypeSquad Brilliance
    [1 << 8, "3aa41de486fa12454c3761e8e223442e"], // HypeSquad Balance
    [1 << 3, "2717692c7dca7289b35297368a940dd0"], // Chasseur de bugs
    [1 << 14, "848f79194d4be5ff5f81505cbd0ce1e6"], // Chasseur de bugs doré
    [1 << 22, "6bdc42827a38498929a4920da12695d9"], // Développeur actif
    [1 << 17, "6df5892e0f35b051f8b61eace34f4967"], // Développeur de bot vérifié
    [1 << 9, "7060786766c9c840eb3019e725d2b358"], // Soutien de la première heure
  ];
  function badgesOf(user, member) {
    const flags = Number(user.flags?.bitfield ?? 0);
    const list = BADGES.filter(([bit]) => flags & bit).map(([, hash]) => hash);
    return list;
  }

  /** Petit diamant rose « booste le serveur ». */
  function boostIcon(createCanvas) {
    const c = createCanvas(80, 80);
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 80, 80);
    g.addColorStop(0, "#ff73fa");
    g.addColorStop(1, "#b845c1");
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(40, 6);
    x.lineTo(70, 40);
    x.lineTo(40, 74);
    x.lineTo(10, 40);
    x.closePath();
    x.fill();
    x.fillStyle = "rgba(255,255,255,.45)";
    x.beginPath();
    x.moveTo(40, 18);
    x.lineTo(56, 40);
    x.lineTo(40, 40);
    x.closePath();
    x.fill();
    return c;
  }

  /** Dessine la carte de profil du membre, comme sur Discord. */
  async function renderCard(member) {
    const lib = canvas?.get?.();
    if (!lib) return null;
    const { createCanvas, loadImage } = lib;
    const user = await member.user.fetch(true).catch(() => member.user); // bannière et couleur
    const W = 900;
    const PAD = 40;
    const roles = member.roles.cache.filter((r) => r.id !== member.guild.id).sort((a, b) => b.position - a.position).first(12);
    // Mise en page des rôles (pour connaître la hauteur)
    const tmp = createCanvas(10, 10).getContext("2d");
    tmp.font = "24px PoppinsMedium";
    const chips = [];
    let x = PAD + 24;
    let y = 0;
    for (const r of roles) {
      const label = fit(tmp, clean(r.name) || "rôle", 300);
      const w = tmp.measureText(label).width + 62;
      if (x + w > W - PAD - 24) {
        x = PAD + 24;
        y += 54;
      }
      chips.push({ x, y, w, label, color: r.hexColor === "#000000" ? "#99aab5" : r.hexColor });
      x += w + 12;
    }
    const rolesH = roles.length ? y + 54 : 0;
    const BANNER = 300;
    const R = 90;
    const H = BANNER + R + 70 + 46 + 36 + 150 + (roles.length ? 70 + rolesH + 20 : 0) + 20;
    const cv = createCanvas(W, H);
    const ctx = cv.getContext("2d");
    // Fond
    ctx.fillStyle = "#111214";
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, 36);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, 36);
    ctx.clip();
    // Bannière (ou couleur du profil)
    const banner = await fetchImage(loadImage, user.bannerURL?.({ size: 1024, extension: "png" }));
    const avatar = await fetchImage(loadImage, member.displayAvatarURL({ size: 256, extension: "png" }));
    // Décoration de profil (cadre autour de la photo) : celle du serveur, sinon celle du compte. Image fixe (passthrough=false).
    const decoData = member.avatarDecorationData ?? user.avatarDecorationData;
    const decoration = decoData?.asset ? await fetchImage(loadImage, `https://cdn.discordapp.com/avatar-decoration-presets/${decoData.asset}.png?size=480&passthrough=false`) : null;
    if (banner) {
      const s = Math.max(W / banner.width, BANNER / banner.height);
      ctx.drawImage(banner, (W - banner.width * s) / 2, (BANNER - banner.height * s) / 2, banner.width * s, banner.height * s);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, BANNER);
      g.addColorStop(0, user.hexAccentColor || "#5865f2");
      g.addColorStop(1, "#1e1f22");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, BANNER);
    }
    const fade = ctx.createLinearGradient(0, BANNER - 120, 0, BANNER);
    fade.addColorStop(0, "rgba(17,18,20,0)");
    fade.addColorStop(1, "rgba(17,18,20,1)");
    ctx.fillStyle = fade;
    ctx.fillRect(0, BANNER - 120, W, 120);
    // Photo avec anneau et statut
    const cx = PAD + R + 10;
    const cy = BANNER;
    ctx.fillStyle = "#111214";
    ctx.beginPath();
    ctx.arc(cx, cy, R + 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    if (avatar) ctx.drawImage(avatar, cx - R, cy - R, R * 2, R * 2);
    else {
      ctx.fillStyle = "#5865f2";
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    }
    ctx.restore();
    // La décoration déborde de la photo comme sur Discord (1,2 fois sa taille)
    if (decoration) {
      const D = R * 2 * 1.2;
      ctx.drawImage(decoration, cx - D / 2, cy - D / 2, D, D);
    }
    const streaming = member.presence?.activities?.some((a) => a.type === 1);
    const status = streaming ? "streaming" : member.presence?.status ?? "offline";
    const dot = { online: "#23a55a", idle: "#f0b232", dnd: "#f23f43", streaming: "#593695" }[status] ?? "#80848e";
    ctx.fillStyle = "#111214";
    ctx.beginPath();
    ctx.arc(cx + R * 0.72, cy + R * 0.72, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(cx + R * 0.72, cy + R * 0.72, 17, 0, Math.PI * 2);
    ctx.fill();
    if (status === "offline") {
      ctx.fillStyle = "#111214";
      ctx.beginPath();
      ctx.arc(cx + R * 0.72, cy + R * 0.72, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    // Badges (en haut à droite, sous la bannière, comme sur Discord)
    const badgeImgs = (await Promise.all(badgesOf(user, member).map((hash) => fetchImage(loadImage, `https://cdn.discordapp.com/badge-icons/${hash}.png`)))).filter(Boolean);
    if (member.premiumSinceTimestamp) badgeImgs.push(boostIcon(createCanvas));
    if (badgeImgs.length) {
      const S = 40, G = 10, bw = badgeImgs.length * S + (badgeImgs.length - 1) * G + 28;
      const bx = W - PAD - bw, by = BANNER + 24;
      ctx.fillStyle = "#1e1f22";
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, S + 20, 16);
      ctx.fill();
      badgeImgs.forEach((img, i) => ctx.drawImage(img, bx + 14 + i * (S + G), by + 10, S, S));
    }
    // Noms
    let ty = BANNER + R + 70;
    ctx.fillStyle = "#f2f3f5";
    ctx.font = "54px PoppinsBold";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(fit(ctx, clean(member.displayName) || user.username, W - PAD * 2), PAD, ty);
    ty += 46;
    ctx.fillStyle = "#b5bac1";
    ctx.font = "30px PoppinsMedium";
    ctx.fillText(fit(ctx, user.username, W - PAD * 2), PAD, ty);
    // Carte « Membre depuis »
    ty += 36;
    const box = (top, h) => {
      ctx.fillStyle = "#1e1f22";
      ctx.beginPath();
      ctx.roundRect(PAD, top, W - PAD * 2, h, 22);
      ctx.fill();
    };
    box(ty, 130);
    ctx.fillStyle = "#f2f3f5";
    ctx.font = "26px PoppinsBold";
    ctx.fillText("Membre depuis", PAD + 24, ty + 46);
    ctx.fillStyle = "#dbdee1";
    ctx.font = "28px PoppinsMedium";
    ctx.fillText(`Discord : ${fmtDate(user.createdTimestamp)}      ${clean(member.guild.name) || "Serveur"} : ${member.joinedTimestamp ? fmtDate(member.joinedTimestamp) : "?"}`, PAD + 24, ty + 96);
    ty += 150;
    // Rôles
    if (roles.length) {
      box(ty, 70 + rolesH);
      ctx.fillStyle = "#f2f3f5";
      ctx.font = "26px PoppinsBold";
      ctx.fillText("Rôles", PAD + 24, ty + 44);
      ctx.font = "24px PoppinsMedium";
      for (const c of chips) {
        const top = ty + 64 + c.y;
        ctx.fillStyle = "#2b2d31";
        ctx.beginPath();
        ctx.roundRect(c.x, top, c.w, 44, 22);
        ctx.fill();
        ctx.fillStyle = c.color;
        ctx.beginPath();
        ctx.arc(c.x + 24, top + 22, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#dbdee1";
        ctx.fillText(c.label, c.x + 42, top + 31);
      }
    }
    ctx.restore();
    return cv.toBuffer("image/png");
  }

  /* ------------------------------------------------------------ vote */
  async function pickMember(guild, c) {
    // Tous les membres (15 s max, sinon ceux déjà connus du bot)
    await Promise.race([guild.members.fetch().catch(() => {}), new Promise((r) => setTimeout(r, 15000))]);
    const all = guild.members.cache.filter((m) => !m.user.bot);
    let pool = all.filter((m) => !c.recent.includes(m.id));
    if (!pool.size) pool = all;
    return pool.random() ?? null;
  }

  function voteText(emojis, member, endsAt) {
    return (
      `## 🌟 Vote de fame : ${member}\n` +
      NOTES.map((n) => `${emojis[n]} = ${n}/10`).join("\n\n") +
      `\n\n-# Réagis avec ta note (un vote par personne) · fin du vote <t:${Math.floor(endsAt / 1000)}:R>`
    );
  }

  /** Lance un vote (finit d'abord celui en cours). */
  async function startVote(guild, { member = null, by = null } = {}) {
    const c = cfg(guild.id);
    if (busy.has(guild.id)) throw new Error("Un vote est déjà en train d'être lancé.");
    const channel = guild.channels.cache.get(c.channelId);
    if (!channel?.isTextBased?.()) throw new Error("Choisis d'abord le salon avec /votefame config.");
    if (!channel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory])) {
      throw new Error(`Je ne peux pas poster dans ${channel} (il me faut Envoyer des messages, Joindre des fichiers et Ajouter des réactions).`);
    }
    busy.add(guild.id);
    try {
      if (c.current) await finishVote(guild).catch(() => {});
      member ??= await pickMember(guild, c);
      if (!member) throw new Error("Aucun membre à choisir.");
      const emojis = await ensureEmojis(guild);
      const card = await renderCard(member).catch((err) => {
        console.error("Vote de fame : image impossible :", err.message);
        return null;
      });
      const endsAt = Date.now() + c.intervalMin * 60e3;
      const msg = await channel.send({
        content: voteText(emojis, member, endsAt),
        files: card ? [new AttachmentBuilder(card, { name: "profil.png" })] : [],
        allowedMentions: { users: [member.id] },
      });
      for (const n of NOTES) await msg.react(emojis[n]).catch(() => {});
      c.current = { messageId: msg.id, channelId: channel.id, userId: member.id, startedAt: Date.now(), endsAt };
      c.recent = [member.id, ...c.recent.filter((id) => id !== member.id)].slice(0, Math.min(50, Math.floor(guild.memberCount / 2)));
      c.nextAt = endsAt;
      save();
      if (by) logger.log(guild, { category: "general", title: "Vote de fame lancé", description: `${member} dans ${channel}\nPar ${by}` });
      return c.current;
    } finally {
      busy.delete(guild.id);
    }
  }

  /** Compte les votes (un par personne, la personne notée ne compte pas). */
  async function countVotes(guild, cur) {
    const c = cfg(guild.id);
    const channel = guild.channels.cache.get(cur.channelId);
    const msg = await channel?.messages.fetch(cur.messageId).catch(() => null);
    if (!msg) return null;
    const byUser = new Map();
    for (const reaction of msg.reactions.cache.values()) {
      const n = noteOf(c, reaction);
      if (!n) continue;
      const users = await reaction.users.fetch({ limit: 100 }).catch(() => null);
      for (const u of users?.values() ?? []) {
        if (u.bot || u.id === cur.userId) continue;
        byUser.set(u.id, [...(byUser.get(u.id) || []), n]);
      }
    }
    const votes = [...byUser.values()].map((list) => list.reduce((a, b) => a + b, 0) / list.length);
    const per = Object.fromEntries(NOTES.map((n) => [n, 0]));
    for (const list of byUser.values()) for (const n of list) per[n]++;
    return { msg, count: votes.length, avg: votes.length ? votes.reduce((a, b) => a + b, 0) / votes.length : null, per };
  }

  async function finishVote(guild) {
    const c = cfg(guild.id);
    const cur = c.current;
    if (!cur) throw new Error("Aucun vote en cours.");
    c.current = null;
    save();
    const r = await countVotes(guild, cur);
    if (!r) return null;
    const member = await guild.members.fetch(cur.userId).catch(() => null);
    const who = member ?? `<@${cur.userId}>`;
    let line;
    let v = null;
    if (!r.count) line = `🗳️ Personne n'a voté pour ${who}.`;
    else {
      v = verdict(r.avg);
      line = `${v.emoji} ${who} ${v.text} ! Moyenne **${r.avg.toFixed(1).replace(".", ",")}/10** (${r.count} vote${r.count > 1 ? "s" : ""})`;
    }
    const emojis = Object.fromEntries(NOTES.map((n) => [n, c.emojis[n] ? `<:fame${n}:${c.emojis[n]}>` : FALLBACK[n]]));
    await r.msg
      .reply({
        embeds: [
          new EmbedBuilder()
            .setColor(!v ? 0x80848e : v.fame ? 0x57c26e : 0xed4245)
            .setTitle("🏁 Résultat du vote de fame")
            .setDescription(
              `${line}\n\n` +
                NOTES.map((n) => `${emojis[n]} ${n}/10 : **${r.per[n]}**`).join(" · ") +
                "\n\n-# 9 à 10 : légende · 7 à 9 : a de la fame · 5 à 7 : un peu de fame · 3 à 5 : pas vraiment · moins de 3 : pas de fame"
            )
            .setThumbnail(member?.displayAvatarURL({ size: 128 }) ?? null),
        ],
        allowedMentions: { users: member ? [member.id] : [] },
      })
      .catch(() => {});
    c.history = [{ userId: cur.userId, at: Date.now(), avg: r.avg, count: r.count, fame: v?.fame ?? null, label: v ? `${v.emoji} ${v.short}` : null, messageId: cur.messageId, channelId: cur.channelId }, ...(c.history || [])].slice(0, 50);
    save();
    return { ...r, verdict: v };
  }

  // Un vote par personne : une nouvelle note remplace l'ancienne
  client.on(Events.MessageReactionAdd, async (reaction, user) => {
    try {
      if (user.bot) return;
      if (reaction.partial) await reaction.fetch().catch(() => null);
      const guild = reaction.message.guild;
      const c = guild && data[guild.id];
      if (!c?.current || c.current.messageId !== reaction.message.id) return;
      const n = noteOf(c, reaction);
      if (!n) return;
      if (user.id === c.current.userId) return reaction.users.remove(user.id).catch(() => {}); // pas de vote pour soi
      for (const other of reaction.message.reactions.cache.values()) {
        if (other === reaction || !noteOf(c, other)) continue;
        if (other.users.cache.has(user.id) || other.count > 1) other.users.remove(user.id).catch(() => {});
      }
    } catch {}
  });

  // Toutes les 30 s : vote terminé → résultat + nouveau membre
  const tick = setInterval(() => {
    if (!client.isReady()) return;
    for (const [guildId, c] of Object.entries(data)) {
      if (!c.enabled || !c.channelId || Date.now() < (c.nextAt || 0) || busy.has(guildId)) continue;
      const guild = client.guilds.cache.get(guildId);
      if (!guild) continue;
      startVote(guild).catch((err) => {
        console.error("Vote de fame :", err.message);
        c.nextAt = Date.now() + 10 * 60e3; // on réessaie dans 10 min
        save();
      });
    }
  }, 30e3);
  tick.unref?.();

  function configure(guild, { channelId, intervalMin, enabled } = {}) {
    const c = cfg(guild.id);
    if (channelId !== undefined) {
      const ch = guild.channels.cache.get(channelId);
      if (!ch?.isTextBased?.()) throw new Error("Salon introuvable.");
      c.channelId = ch.id;
    }
    if (intervalMin !== undefined) {
      if (!INTERVALS.some(([v]) => v === intervalMin)) throw new Error("Intervalle invalide.");
      c.intervalMin = intervalMin;
      if (c.current) c.nextAt = Math.min(c.nextAt, c.current.startedAt + intervalMin * 60e3);
    }
    if (enabled !== undefined) {
      c.enabled = !!enabled;
      if (c.enabled && !c.current) c.nextAt = Date.now(); // premier vote tout de suite
    }
    if (c.enabled && !c.channelId) throw new Error("Choisis un salon.");
    save();
    return status(guild);
  }

  function status(guild) {
    const c = cfg(guild.id);
    return {
      enabled: c.enabled,
      channelId: c.channelId,
      intervalMin: c.intervalMin,
      intervals: INTERVALS.map(([value, label]) => ({ value, label })),
      nextAt: c.enabled ? c.nextAt : null,
      current: c.current,
      emojisCreated: NOTES.filter((n) => c.emojis[n]).length,
      history: (c.history || []).slice(0, 15),
    };
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("votefame")
    .setDescription("Vote de fame : une personne au hasard, les membres la notent")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("config")
        .setDescription("Salon et fréquence des votes (staff)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon où le bot poste les votes").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addIntegerOption((o) => o.setName("intervalle").setDescription("Une nouvelle personne toutes les…").addChoices(...INTERVALS.map(([value, name]) => ({ name, value }))))
        .addBooleanOption((o) => o.setName("actif").setDescription("Activer les votes automatiques ?"))
    )
    .addSubcommand((s) => s.setName("maintenant").setDescription("Lancer un vote tout de suite (staff)").addUserOption((o) => o.setName("membre").setDescription("La personne (au hasard sinon)")))
    .addSubcommand((s) => s.setName("arreter").setDescription("Finir le vote en cours et donner le résultat (staff)"))
    .addSubcommand((s) => s.setName("statut").setDescription("Voir la configuration et les derniers résultats"));

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const reply = (content) => (interaction.deferred || interaction.replied ? interaction.editReply({ content }) : interaction.reply({ content, ephemeral: true }));
    const isStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild);
    try {
      if (sub === "statut") {
        const s = status(guild);
        const hist = s.history.slice(0, 5).map((h) => `• <@${h.userId}> : ${h.count ? `${h.avg.toFixed(1).replace(".", ",")}/10 ${h.label ?? (h.fame ? "🌟" : "❌")}` : "aucun vote"}`);
        return reply(
          `**Vote de fame** : ${s.enabled ? "✅ actif" : "⏸️ en pause"} · salon ${s.channelId ? `<#${s.channelId}>` : "non choisi"} · une personne toutes les **${intervalLabel(s.intervalMin)}**` +
            (s.current ? `\nVote en cours : <@${s.current.userId}>, fin <t:${Math.floor(s.current.endsAt / 1000)}:R>` : "") +
            (hist.length ? `\n\nDerniers résultats :\n${hist.join("\n")}` : "")
        );
      }
      if (!isStaff) return reply("❌ Il faut la permission **Gérer le serveur**.");
      if (sub === "config") {
        const ch = interaction.options.getChannel("salon");
        const iv = interaction.options.getInteger("intervalle");
        const on = interaction.options.getBoolean("actif");
        const s = configure(guild, { channelId: ch?.id ?? (cfg(guild.id).channelId ? undefined : interaction.channelId), intervalMin: iv ?? undefined, enabled: on ?? (ch || iv ? true : undefined) });
        return reply(`✅ Vote de fame ${s.enabled ? "**activé**" : "**en pause**"} dans <#${s.channelId}> : une nouvelle personne toutes les **${intervalLabel(s.intervalMin)}**.${s.enabled && !s.current ? "\nLe premier vote arrive dans moins d'une minute." : ""}`);
      }
      if (sub === "arreter") {
        await interaction.deferReply({ ephemeral: true });
        const r = await finishVote(guild);
        return reply(r ? "✅ Vote terminé, le résultat est posté." : "Vote terminé (message introuvable).");
      }
      await interaction.deferReply({ ephemeral: true });
      const user = interaction.options.getUser("membre");
      const member = user ? await guild.members.fetch(user.id).catch(() => null) : null;
      if (user && !member) return reply("❌ Ce membre n'est pas sur le serveur.");
      if (!cfg(guild.id).channelId) configure(guild, { channelId: interaction.channelId });
      const cur = await startVote(guild, { member, by: interaction.user.tag });
      return reply(`✅ Vote lancé pour <@${cur.userId}> dans <#${cur.channelId}>.`);
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "votefame",
    handle,
    helpCategory: "communaute",
    helpAfter: "arewelegit",
    votefame: {
      status,
      configure,
      start: (guild, opts) => startVote(guild, opts),
      finish: finishVote,
      renderCard,
    },
  };
};
