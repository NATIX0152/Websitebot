/*
 * Mute temporaire : /tempmute membre:@x duree:3j raison:…
 *
 * Utilise l'exclusion temporaire de Discord (le membre ne peut plus écrire, parler ni réagir).
 * Discord limite une exclusion à 28 jours : pour un mute plus long (jusqu'à 1 an), le bot la
 * renouvelle tout seul. Le mute est remis si le membre quitte et revient sur le serveur.
 * À la fin, le membre reçoit un MP et c'est noté dans les logs.
 *
 *   /tempmute membre duree [raison]   rendre muet pour une durée (10m, 2h, 3j, 2sem, 1mois…)
 *   /tempmutes                         voir les mutes temporaires en cours
 *   /unmute                            lève le mute (commande déjà existante)
 *
 * Données : data/tempmute.json → { guildId: { userId: { until, reason, by, at, tag } } }
 */
const fs = require("fs");
const path = require("path");

const DISCORD_MAX = 28 * 864e5 - 60e3; // un peu moins de 28 jours
const MAX_MS = 365 * 864e5;
const MIN_MS = 60e3;
const RENEW_BEFORE_MS = 6 * 3600e3; // on renouvelle l'exclusion quand il lui reste moins de 6 h

const UNITS = [
  [/^(ans?|a|y)$/, 365 * 864e5],
  [/^(mois|mo)$/, 30 * 864e5],
  [/^(semaines?|sem|w)$/, 7 * 864e5],
  [/^(jours?|j|d)$/, 864e5],
  [/^(heures?|h)$/, 3600e3],
  [/^(minutes?|min|mn|m)$/, 60e3],
  [/^(secondes?|sec|s)$/, 1e3],
];

/** « 1h30 », « 2 jours », « 3sem », « 1mois 2j »… → millisecondes (null si incompréhensible). */
function parseDuration(text) {
  const s = String(text || "").toLowerCase().replace(/,/g, ".").replace(/\s+/g, "");
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60e3); // un nombre seul = minutes
  const re = /(\d+(?:\.\d+)?)([a-zé]+)?/gy;
  let total = 0;
  let lastUnit = null;
  let m;
  let pos = 0;
  while (pos < s.length && (m = re.exec(s))) {
    pos = re.lastIndex;
    const n = Number(m[1]);
    let unit = m[2];
    if (!unit) {
      // « 1h30 » : le nombre sans unité après des heures = minutes
      if (lastUnit === 3600e3) unit = "m";
      else if (lastUnit === 60e3) unit = "s";
      else return null;
    }
    const found = UNITS.find(([r]) => r.test(unit));
    if (!found) return null;
    total += n * found[1];
    lastUnit = found[1];
  }
  if (pos !== s.length) return null;
  return Math.round(total);
}

function formatDuration(ms) {
  const parts = [];
  let rest = Math.round(ms / 60e3); // en minutes
  const d = Math.floor(rest / 1440);
  rest -= d * 1440;
  const h = Math.floor(rest / 60);
  const min = rest - h * 60;
  if (d) parts.push(`${d} jour${d > 1 ? "s" : ""}`);
  if (h) parts.push(`${h} h`);
  if (min) parts.push(`${min} min`);
  return parts.join(" ") || "moins d'une minute";
}

module.exports = function tempmute({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, Events } = discord;
  const FILE = path.join(dataDir, "tempmute.json");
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
  const entryOf = (guildId, userId) => data[guildId]?.[userId] || null;
  const removeEntry = (guildId, userId) => {
    if (!data[guildId]?.[userId]) return null;
    const e = data[guildId][userId];
    delete data[guildId][userId];
    if (!Object.keys(data[guildId]).length) delete data[guildId];
    save();
    return e;
  };
  const renewing = new Set(); // exclusions posées par le bot lui-même (pas un « unmute » manuel)

  async function applyTimeout(member, entry, why) {
    const left = entry.until - Date.now();
    if (left <= 0) return;
    const key = `${member.guild.id}:${member.id}`;
    renewing.add(key);
    try {
      await member.timeout(Math.min(left, DISCORD_MAX), why);
    } finally {
      setTimeout(() => renewing.delete(key), 5000).unref?.();
    }
  }

  /** Vérifie si l'on peut rendre ce membre muet ; renvoie un message d'erreur sinon. */
  function problemOf(guild, member, executor) {
    if (!member) return "Ce membre n'est pas sur le serveur.";
    if (member.id === client.user.id) return "Je ne peux pas me rendre muet moi-même.";
    if (executor && member.id === executor.id) return "Tu ne peux pas te rendre muet toi-même.";
    if (member.id === guild.ownerId) return "Impossible de rendre muet le propriétaire du serveur.";
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return "Discord ne permet pas de rendre muet un administrateur.";
    if (executor && executor.id !== guild.ownerId && member.roles.highest.position >= executor.roles.highest.position) {
      return "Ce membre a un rôle égal ou supérieur au tien.";
    }
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ModerateMembers)) return "Il me manque la permission « Exclure temporairement des membres ».";
    if (!member.moderatable) return "Mon rôle doit être au-dessus du sien pour le rendre muet.";
    return null;
  }

  /** Rend muet ; `executor` = membre qui lance la commande (null depuis le site). */
  async function mute(guild, member, durationMs, reason, executor, byUser) {
    const p = problemOf(guild, member, executor);
    if (p) throw new Error(p);
    if (!durationMs || durationMs < MIN_MS) throw new Error("Durée trop courte (1 minute minimum).");
    if (durationMs > MAX_MS) throw new Error("Durée trop longue (1 an maximum).");
    const by = byUser || executor?.user || client.user;
    const entry = { until: Date.now() + durationMs, reason: reason || null, by: by.id, at: Date.now(), tag: member.user.tag };
    await applyTimeout(member, entry, `Mute temporaire (${formatDuration(durationMs)}) : ${reason || "sans raison"} — par ${by.tag}`);
    data[guild.id] ??= {};
    data[guild.id][member.id] = entry;
    save();
    const until = Math.floor(entry.until / 1000);
    member
      .send(`🔇 Tu as été rendu muet sur **${guild.name}** pendant **${formatDuration(durationMs)}** (fin <t:${until}:f>, <t:${until}:R>).\nRaison : ${reason || "aucune"}`)
      .catch(() => {});
    logger.log(guild, {
      category: "sanctions",
      level: "warn",
      title: "Mute temporaire",
      description: `${member} (${member.user.tag}) par ${by} pendant **${formatDuration(durationMs)}**\nFin : <t:${until}:f> (<t:${until}:R>)\nRaison : ${reason || "aucune"}`,
      user: member.user,
    });
    return entry;
  }

  async function unmute(guild, userId, byUser, why = "levé") {
    const entry = removeEntry(guild.id, userId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member?.isCommunicationDisabled()) {
      renewing.add(`${guild.id}:${userId}`);
      await member.timeout(null, `Mute temporaire ${why} par ${byUser?.tag ?? "le bot"}`).catch(() => {});
      setTimeout(() => renewing.delete(`${guild.id}:${userId}`), 5000).unref?.();
    }
    if (entry) {
      logger.log(guild, {
        category: "sanctions",
        level: "ok",
        title: "Mute temporaire levé",
        description: `<@${userId}> (${entry.tag}) peut de nouveau parler${byUser ? ` — levé par ${byUser}` : ""}.`,
      });
      member?.send(`🔊 Ton mute sur **${guild.name}** a été levé : tu peux de nouveau parler.`).catch(() => {});
    }
    return entry;
  }

  /* ------------------------------------------------------------ minuterie */
  async function check() {
    if (!client.isReady()) return;
    for (const [guildId, users] of Object.entries(data)) {
      const guild = client.guilds.cache.get(guildId);
      if (!guild) continue;
      for (const [userId, entry] of Object.entries(users)) {
        if (Date.now() >= entry.until) {
          removeEntry(guildId, userId);
          logger.log(guild, { category: "sanctions", level: "ok", title: "Fin du mute temporaire", description: `<@${userId}> (${entry.tag}) peut de nouveau parler.` });
          const member = await guild.members.fetch(userId).catch(() => null);
          if (member) {
            // L'exclusion Discord se termine en même temps (ou on la retire si elle dépasse)
            if (member.communicationDisabledUntilTimestamp > Date.now() + 60e3) await member.timeout(null, "Fin du mute temporaire").catch(() => {});
            member.send(`🔊 Ton mute sur **${guild.name}** est terminé : tu peux de nouveau parler.`).catch(() => {});
          }
          continue;
        }
        // Mute de plus de 28 jours : renouveler l'exclusion avant qu'elle se termine
        const member = guild.members.cache.get(userId) || (await guild.members.fetch(userId).catch(() => null));
        if (!member) continue; // parti du serveur : remis à son retour
        const ends = member.communicationDisabledUntilTimestamp || 0;
        if (ends - Date.now() < RENEW_BEFORE_MS && entry.until - ends > 60e3) {
          await applyTimeout(member, entry, "Mute temporaire : renouvellement automatique").catch((err) => console.warn(`[${guild.name}] Renouvellement du mute de ${entry.tag} impossible : ${err.message}`));
        }
      }
    }
  }
  const timer = setInterval(() => check().catch(() => {}), 60e3);
  timer.unref?.();
  client.on(Events.ClientReady, () => setTimeout(() => check().catch(() => {}), 10e3));

  // Revient sur le serveur pendant son mute : on le remet
  client.on(Events.GuildMemberAdd, (member) => {
    const entry = entryOf(member.guild.id, member.id);
    if (!entry || entry.until <= Date.now()) return;
    applyTimeout(member, entry, "Mute temporaire toujours en cours (retour sur le serveur)")
      .then(() => logger.log(member.guild, { category: "sanctions", level: "warn", title: "Mute temporaire remis", description: `${member} est revenu pendant son mute : il est de nouveau muet jusqu'à <t:${Math.floor(entry.until / 1000)}:f>.` }))
      .catch(() => {});
  });

  // Un modérateur retire l'exclusion à la main (clic droit → Retirer l'exclusion) : le mute est levé
  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    if (oldMember.partial) return;
    const entry = entryOf(newMember.guild.id, newMember.id);
    if (!entry || renewing.has(`${newMember.guild.id}:${newMember.id}`)) return;
    const was = oldMember.communicationDisabledUntilTimestamp || 0;
    const now = newMember.communicationDisabledUntilTimestamp || 0;
    if (was > Date.now() && now <= Date.now() && entry.until > Date.now() + 5000) {
      removeEntry(newMember.guild.id, newMember.id);
      logger.log(newMember.guild, { category: "sanctions", level: "ok", title: "Mute temporaire levé", description: `L'exclusion de ${newMember} a été retirée à la main : son mute temporaire est terminé.` });
    }
  });

  /* ------------------------------------------------------------ commandes */
  const definitions = [
    new SlashCommandBuilder()
      .setName("tempmute")
      .setDescription("Rendre un membre muet pendant une durée (jusqu'à 1 an)")
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .setDMPermission(false)
      .addUserOption((o) => o.setName("membre").setDescription("Membre à rendre muet").setRequired(true))
      .addStringOption((o) => o.setName("duree").setDescription("Durée : 30m, 2h, 1h30, 3j, 2sem, 1mois… (max 1 an)").setRequired(true).setMaxLength(30))
      .addStringOption((o) => o.setName("raison").setDescription("Raison").setMaxLength(400)),
    new SlashCommandBuilder()
      .setName("tempmutes")
      .setDescription("Voir les mutes temporaires en cours")
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .setDMPermission(false),
  ];

  function listOf(guild) {
    return Object.entries(data[guild.id] || {})
      .filter(([, e]) => e.until > Date.now())
      .sort((a, b) => a[1].until - b[1].until)
      .map(([userId, e]) => ({ userId, ...e }));
  }

  async function handle(interaction) {
    const guild = interaction.guild;
    if (interaction.commandName === "tempmutes") {
      const list = listOf(guild);
      const embed = new EmbedBuilder()
        .setColor(0xf0b232)
        .setTitle(`⏳ Mutes temporaires (${list.length})`)
        .setDescription(
          list.length
            ? list
                .slice(0, 25)
                .map((e) => `<@${e.userId}> — fin <t:${Math.floor(e.until / 1000)}:R>${e.reason ? ` · ${e.reason.slice(0, 80)}` : ""}`)
                .join("\n")
            : "Personne n'est muet en ce moment."
        )
        .setFooter({ text: "Pour lever un mute : /unmute" });
      return interaction.reply({ embeds: [embed], ephemeral: true, allowedMentions: { parse: [] } });
    }
    const user = interaction.options.getUser("membre", true);
    const text = interaction.options.getString("duree", true);
    const reason = interaction.options.getString("raison") ?? null;
    const ms = parseDuration(text);
    if (!ms) return interaction.reply({ content: "Durée incompréhensible. Exemples : `30m`, `2h`, `1h30`, `3j`, `2sem`, `1mois` (max 1 an).", ephemeral: true });
    const member = await guild.members.fetch(user.id).catch(() => null);
    try {
      const entry = await mute(guild, member, ms, reason, interaction.member, interaction.user);
      const until = Math.floor(entry.until / 1000);
      const long = ms > DISCORD_MAX ? "\n-# Discord limite une exclusion à 28 jours : je la renouvelle tout seul jusqu'à la fin." : "";
      return interaction.reply({ content: `🔇 ${user} est muet pendant **${formatDuration(ms)}** (fin <t:${until}:f>, <t:${until}:R>).${reason ? `\nRaison : ${reason}` : ""}${long}`, allowedMentions: { parse: [] } });
    } catch (err) {
      return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
    }
  }

  // /unmute (commande du bot) ou un nouveau /mute : le mute temporaire en cours est oublié
  function guard(interaction) {
    if (!interaction.isChatInputCommand?.() || !interaction.guild) return;
    if (interaction.commandName !== "unmute" && interaction.commandName !== "mute") return;
    const user = interaction.options.getUser("membre");
    if (user && removeEntry(interaction.guild.id, user.id) && interaction.commandName === "unmute") {
      logger.log(interaction.guild, { category: "sanctions", level: "ok", title: "Mute temporaire levé", description: `${user} — levé par ${interaction.user} avec /unmute.` });
    }
  }

  return {
    definitions,
    handles: (name) => name === "tempmute" || name === "tempmutes",
    handle,
    guard,
    helpCategory: "moderation",
    helpAfter: "mute",
    tempmute: {
      list: listOf,
      parseDuration,
      formatDuration,
      async add(guild, userId, durationText, reason, byUser) {
        const ms = parseDuration(durationText);
        if (!ms) throw new Error("Durée incompréhensible. Exemples : 30m, 2h, 1h30, 3j, 2sem, 1mois.");
        const member = await guild.members.fetch(userId).catch(() => null);
        return mute(guild, member, ms, reason, null, byUser);
      },
      remove: (guild, userId, byUser) => unmute(guild, userId, byUser),
    },
  };
};

module.exports.parseDuration = parseDuration;
