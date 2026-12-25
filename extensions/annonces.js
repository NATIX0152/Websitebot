/*
 * Annonces programmées : un message envoyé à une date et une heure choisies (heure de Paris),
 * une seule fois ou en boucle (chaque heure, chaque jour, chaque semaine).
 *
 *   /annonce programmer salon message quand [repeter] [titre] [couleur] [image] [mention]
 *        quand : « 25/12 18:00 », « 25/12/2026 18h30 », « 18:00 », « demain 9h », « lundi 20h », « dans 2h », « dans 30m »
 *        titre / couleur / image : l'annonce est envoyée dans un encadré (embed)
 *   /annonce liste | supprimer id | envoyer id (tout de suite)
 *
 * Données : data/annonces.json → { guildId: [ { id, channelId, content, title, color, image, mention,
 *            repeat: "none"|"hourly"|"daily"|"weekly", next, createdBy, sent, lastSent, lastError } ] }
 */
const fs = require("fs");
const path = require("path");

const TZ = "Europe/Paris";
const REPEATS = { none: "une seule fois", hourly: "chaque heure", daily: "chaque jour", weekly: "chaque semaine" };
const DAY_KEYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/* ------------------------------------------------------------ heure de Paris */
const PARTS = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
function parisParts(t) {
  const o = Object.fromEntries(PARTS.formatToParts(new Date(t)).map((p) => [p.type, Number(p.value)]));
  return { y: o.year, m: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second };
}
/** Date/heure de Paris → horodatage. */
function parisToUtc(y, m, d, h, mi) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const offset = (t) => {
    const p = parisParts(t);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
  };
  let t = guess - offset(guess);
  t = guess - offset(t); // second passage pour les changements d'heure
  return t;
}
function fmtParis(t) {
  return new Date(t).toLocaleString("fr-FR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Texte → horodatage (heure de Paris), ou null. */
function parseWhen(text, now = Date.now()) {
  let t = String(text || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
  if (!t) return null;
  // Format du site : 2026-12-25T18:00
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})t(\d{2}):(\d{2})$/);
  if (m) return parisToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]);
  m = t.match(/^dans (\d+) ?(m|min|minutes?|h|heures?|j|jours?)$/);
  if (m) return now + Number(m[1]) * (/^m/.test(m[2]) ? 60e3 : /^h/.test(m[2]) ? 36e5 : 864e5);
  const time = t.match(/(\d{1,2}) ?(?:h|:) ?(\d{2})?$/);
  const hh = time ? Number(time[1]) : 9;
  const mm = time ? Number(time[2] || 0) : 0;
  if (hh > 23 || mm > 59) return null;
  const rest = (time ? t.slice(0, time.index) : t).trim().replace(/ a$| à$/, "").trim();
  const p = parisParts(now);
  let y = p.y;
  let mo = p.m;
  let d = p.d;
  let explicitDay = true;
  if (!rest || rest === "aujourd'hui" || rest === "aujourdhui") explicitDay = Boolean(rest);
  else if (rest === "demain") [y, mo, d] = shift(p, 1);
  else if (rest === "apres-demain" || rest === "apres demain") [y, mo, d] = shift(p, 2);
  else if (DAY_KEYS.includes(rest)) {
    const today = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    let diff = (DAY_KEYS.indexOf(rest) - today + 7) % 7;
    if (diff === 0 && parisToUtc(p.y, p.m, p.d, hh, mm) <= now) diff = 7;
    [y, mo, d] = shift(p, diff);
  } else {
    const dm = rest.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
    if (!dm) return null;
    d = Number(dm[1]);
    mo = Number(dm[2]);
    y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : p.y;
    const check = new Date(Date.UTC(y, mo - 1, d));
    if (check.getUTCMonth() !== mo - 1) return null;
    if (!dm[3] && parisToUtc(y, mo, d, hh, mm) < now - 864e5) y++; // 05/01 tapé en décembre
  }
  let at = parisToUtc(y, mo, d, hh, mm);
  if (!explicitDay && at <= now) at = parisToUtc(...shift(p, 1), hh, mm); // « 18:00 » déjà passé → demain
  return at;
}
function shift(p, days) {
  const x = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
}
/** Prochaine date d'une annonce qui se répète (même heure de Paris, même avec les changements d'heure). */
function advance(a, now = Date.now()) {
  let next = a.next;
  let guard = 0;
  while (next <= now && guard++ < 10000) {
    if (a.repeat === "hourly") next += 36e5;
    else {
      const p = parisParts(next);
      next = parisToUtc(...shift(p, a.repeat === "weekly" ? 7 : 1), p.h, p.mi);
    }
  }
  return next;
}

module.exports = function annonces({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ChannelType } = discord;
  const FILE = path.join(dataDir, "annonces.json");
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
  const listOf = (guildId) => (data[guildId] ??= []);

  function payloadOf(a) {
    const content = String(a.content || "").replace(/\\n/g, "\n");
    const ping = a.mention === "everyone" ? "@everyone" : a.mention === "here" ? "@here" : /^\d+$/.test(a.mention || "") ? `<@&${a.mention}>` : "";
    const allowedMentions = a.mention === "everyone" || a.mention === "here" ? { parse: ["everyone"] } : /^\d+$/.test(a.mention || "") ? { roles: [a.mention] } : { parse: [] };
    if (a.title || a.image || a.color) {
      const e = new EmbedBuilder().setColor(a.color ? parseInt(a.color.replace("#", ""), 16) : 0x5865f2).setDescription(content || null);
      if (a.title) e.setTitle(a.title);
      if (a.image) e.setImage(a.image);
      return { content: ping || undefined, embeds: [e], allowedMentions };
    }
    return { content: `${ping ? `${ping}\n` : ""}${content}`, allowedMentions };
  }

  async function sendNow(guild, a) {
    const channel = guild.channels.cache.get(a.channelId);
    if (!channel?.isTextBased?.()) throw new Error("salon introuvable");
    const msg = await channel.send(payloadOf(a));
    a.sent = (a.sent || 0) + 1;
    a.lastSent = Date.now();
    a.lastError = null;
    if (channel.type === ChannelType.GuildAnnouncement) msg.crosspost?.().catch(() => {});
    return msg;
  }

  // Vérifie toutes les 20 s les annonces à envoyer
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const now = Date.now();
      let changed = false;
      for (const [guildId, list] of Object.entries(data)) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        for (const a of [...list]) {
          if (a.paused || a.next > now) continue;
          changed = true;
          // Plus de 12 h de retard (bot éteint) : on n'envoie pas une vieille annonce unique
          const late = now - a.next > 12 * 36e5;
          if (!(late && a.repeat === "none")) {
            await sendNow(guild, a).catch((err) => {
              a.lastError = err.message;
              logger?.log(guild, { category: "general", level: "warn", title: "Annonce programmée", description: `Envoi impossible dans <#${a.channelId}> : ${err.message}` });
            });
          }
          if (a.repeat === "none") list.splice(list.indexOf(a), 1);
          else a.next = advance(a, now);
        }
      }
      if (changed) save();
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => tick().catch(() => {}), 20e3);
  timer.unref?.();

  /* ------------------------------------------------------------ actions */
  function schedule(guild, { channelId, content, when, repeat = "none", title, color, image, mention, by }) {
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isTextBased?.()) throw new Error("Salon introuvable.");
    if (!String(content || "").trim() && !image) throw new Error("Écris le message de l'annonce.");
    if (!REPEATS[repeat]) throw new Error("Répétition invalide.");
    const next = typeof when === "number" ? when : parseWhen(when);
    if (!next) throw new Error(`Date incomprise : « ${when} ». Exemples : 25/12 18:00, demain 9h, lundi 20h, dans 2h.`);
    if (next < Date.now() - 60e3) throw new Error("Cette date est déjà passée.");
    if (color && !/^#?[0-9a-f]{6}$/i.test(color)) throw new Error("Couleur invalide (ex. #ff0000).");
    if (image && !/^https?:\/\/\S+$/i.test(image)) throw new Error("L'image doit être un lien (https://…).");
    const list = listOf(guild.id);
    if (list.length >= 50) throw new Error("50 annonces programmées maximum.");
    const a = {
      id: Math.random().toString(36).slice(2, 8),
      channelId,
      content: String(content || "").slice(0, 2000),
      title: title ? String(title).slice(0, 256) : null,
      color: color ? `#${color.replace("#", "")}` : null,
      image: image || null,
      mention: mention || null,
      repeat,
      next,
      createdBy: by || null,
      sent: 0,
      lastSent: null,
      lastError: null,
    };
    list.push(a);
    save();
    logger?.log(guild, { category: "general", title: "Annonce programmée", description: `Dans <#${channelId}> le ${fmtParis(next)} (${REPEATS[repeat]})${by ? ` par <@${by}>` : ""}` });
    return a;
  }
  function remove(guild, id) {
    const list = listOf(guild.id);
    const i = list.findIndex((a) => a.id === id);
    if (i < 0) throw new Error("Annonce introuvable.");
    list.splice(i, 1);
    save();
  }
  async function sendById(guild, id) {
    const a = listOf(guild.id).find((x) => x.id === id);
    if (!a) throw new Error("Annonce introuvable.");
    await sendNow(guild, a);
    save();
    return a;
  }
  const status = (guild) => ({
    annonces: listOf(guild.id)
      .slice()
      .sort((a, b) => a.next - b.next)
      .map((a) => ({ ...a, nextText: fmtParis(a.next), repeatText: REPEATS[a.repeat], channelName: guild.channels.cache.get(a.channelId)?.name ?? null })),
  });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("annonce")
    .setDescription("Annonces programmées")
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand((s) =>
      s
        .setName("programmer")
        .setDescription("Programmer une annonce (heure de Paris)")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((o) => o.setName("message").setDescription("Texte de l'annonce (\\n = retour à la ligne)").setRequired(true).setMaxLength(2000))
        .addStringOption((o) => o.setName("quand").setDescription("25/12 18:00, demain 9h, lundi 20h, dans 2h…").setRequired(true).setMaxLength(40))
        .addStringOption((o) =>
          o
            .setName("repeter")
            .setDescription("Répéter l'annonce (défaut : une seule fois)")
            .addChoices({ name: "une seule fois", value: "none" }, { name: "chaque heure", value: "hourly" }, { name: "chaque jour", value: "daily" }, { name: "chaque semaine", value: "weekly" })
        )
        .addStringOption((o) => o.setName("titre").setDescription("Titre (l'annonce sera dans un encadré)").setMaxLength(256))
        .addStringOption((o) => o.setName("couleur").setDescription("Couleur de l'encadré, ex. #ff0000").setMaxLength(7))
        .addStringOption((o) => o.setName("image").setDescription("Lien d'une image (https://…)").setMaxLength(500))
        .addStringOption((o) => o.setName("mention").setDescription("Mentionner").addChoices({ name: "@everyone", value: "everyone" }, { name: "@here", value: "here" }))
        .addRoleOption((o) => o.setName("role").setDescription("Mentionner un rôle"))
    )
    .addSubcommand((s) => s.setName("liste").setDescription("Voir les annonces programmées"))
    .addSubcommand((s) => s.setName("supprimer").setDescription("Supprimer une annonce").addStringOption((o) => o.setName("id").setDescription("ID (voir /annonce liste)").setRequired(true).setMaxLength(10)))
    .addSubcommand((s) => s.setName("envoyer").setDescription("Envoyer une annonce tout de suite").addStringOption((o) => o.setName("id").setDescription("ID (voir /annonce liste)").setRequired(true).setMaxLength(10)));

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
    try {
      if (sub === "programmer") {
        const role = interaction.options.getRole("role");
        let mention = role?.id ?? interaction.options.getString("mention");
        if (mention && !interaction.memberPermissions?.has(PermissionFlagsBits.MentionEveryone) && interaction.user.id !== guild.ownerId) return reply("❌ Il te faut la permission « Mentionner @everyone » pour une annonce avec mention.");
        const a = schedule(guild, {
          channelId: interaction.options.getChannel("salon", true).id,
          content: interaction.options.getString("message", true),
          when: interaction.options.getString("quand", true),
          repeat: interaction.options.getString("repeter") ?? "none",
          title: interaction.options.getString("titre"),
          color: interaction.options.getString("couleur"),
          image: interaction.options.getString("image"),
          mention,
          by: interaction.user.id,
        });
        return reply(`✅ Annonce \`${a.id}\` programmée dans <#${a.channelId}> le **${fmtParis(a.next)}** (${REPEATS[a.repeat]}).`);
      }
      if (sub === "liste") {
        const l = status(guild).annonces;
        return reply(l.length ? l.map((a) => `\`${a.id}\` · <#${a.channelId}> · **${a.nextText}** · ${a.repeatText}\n> ${(a.title || a.content).replace(/\n/g, " ").slice(0, 80)}`).join("\n").slice(0, 1900) : "Aucune annonce programmée.");
      }
      if (sub === "supprimer") {
        remove(guild, interaction.options.getString("id", true).trim());
        return reply("✅ Annonce supprimée.");
      }
      if (sub === "envoyer") {
        await sendById(guild, interaction.options.getString("id", true).trim());
        return reply("✅ Annonce envoyée.");
      }
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "annonce",
    handle,
    helpCategory: "gestion",
    annonces: { status, schedule, remove, send: sendById, parseWhen },
  };
};
module.exports.parseWhen = parseWhen;
module.exports.advance = advance;
