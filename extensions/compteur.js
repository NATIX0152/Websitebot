/*
 * Compteur infini : dans un salon, les membres comptent 1, 2, 3… sans fin.
 *  - un message qui n'est pas un nombre est supprimé ;
 *  - un mauvais nombre est supprimé, et le bot dit à la personne qu'elle s'est trompée
 *    (message effacé tout seul après quelques secondes) ; le compte ne repart PAS à zéro ;
 *  - par défaut, on ne peut pas compter deux fois de suite (réglable) ;
 *  - 🎉 tous les 100.
 *
 *   /compteur salon:#compteur [deux_fois_de_suite]   activer (staff)
 *   /compteur desactiver   /compteur definir nombre   (staff)
 *   /compteur statut   /compteur classement
 *
 * Données : data/compteur.json → { guildId: { enabled, channelId, current, lastUserId, lastMessageId,
 *                                              record, allowTwice, users: { id: n }, errors: { id: n } } }
 */
const fs = require("fs");
const path = require("path");

const ERROR_TTL = 5000;

module.exports = function compteur({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "compteur.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    data = {};
  }
  let timer = null;
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data));
  };
  const saveSoon = () => {
    if (!timer) timer = setTimeout(saveNow, 3000);
  };
  const cfg = (guildId) => (data[guildId] ??= { enabled: false, channelId: null, current: 0, lastUserId: null, lastMessageId: null, record: 0, allowTwice: false, users: {}, errors: {} });

  // Salons de comptage : l'anti-spam ne les compte pas (on écrit vite)
  globalThis.__bingoSalons ??= new Set();
  const counting = new Set();
  const syncSets = () => {
    for (const id of counting) globalThis.__bingoSalons.delete(id);
    counting.clear();
    for (const c of Object.values(data)) if (c.enabled && c.channelId) counting.add(c.channelId);
    for (const id of counting) globalThis.__bingoSalons.add(id);
  };
  syncSets();

  const fmt = (n) => Number(n).toLocaleString("fr-FR");
  /** « 12 », « 1 000 », « 1.000 » → 12 / 1000 ; sinon null. */
  function parseNumber(text) {
    const t = String(text || "").trim();
    // « 1000 », « 1 000 » ou « 1.000 » (séparateurs de milliers seulement : « 1,5 » n'est pas accepté)
    if (!/^\d{1,15}$/.test(t) && !/^\d{1,3}(?:[ \u202f\u00a0.]\d{3})+$/.test(t)) return null;
    return Number(t.replace(/[ \u202f\u00a0.]/g, ""));
  }

  /** Supprime un message du salon ; renvoie null si c'est fait, sinon la raison en français. */
  let lastDeleteError = null;
  async function remove(message) {
    try {
      await message.delete();
      return null;
    } catch (err) {
      if (err.code === 10008) return null; // déjà supprimé
      const why = err.code === 50013 ? "il me manque la permission « Gérer les messages » dans ce salon" : `Discord a refusé (${err.code ?? err.status ?? err.message})`;
      if (lastDeleteError !== why) console.error(`🔢 Compteur : suppression impossible dans #${message.channel?.name} : ${why}`);
      lastDeleteError = why;
      return why;
    }
  }
  /** Supprime le message, puis prévient la personne (message effacé après 5 s). */
  async function reject(message, text) {
    const why = await remove(message);
    const content = why ? `${text}\n⚠️ Je n'ai pas pu supprimer ton message : ${why}.` : text;
    const m = await message.channel.send({ content, allowedMentions: { users: [message.author.id] } }).catch(() => null);
    if (m) setTimeout(() => m.delete().catch(() => {}), why ? ERROR_TTL * 3 : ERROR_TTL).unref?.();
  }

  client.on(Events.MessageCreate, (message) => {
    if (!message.guild || !counting.has(message.channelId)) return;
    if (message.author.id === client.user?.id) return;
    const c = cfg(message.guild.id);
    if (!c.enabled || c.channelId !== message.channelId) return;
    if (message.author.bot || message.webhookId || message.system) return void remove(message);
    const n = parseNumber(message.content);
    // Pas un nombre (texte, image, sticker…) : supprimé sans bruit
    if (n === null || message.attachments.size || message.stickers?.size) return void remove(message);
    const expected = c.current + 1;
    if (!c.allowTwice && c.lastUserId === message.author.id) {
      c.errors[message.author.id] = (c.errors[message.author.id] || 0) + 1;
      saveSoon();
      return void reject(message, `❌ ${message.author}, tu ne peux pas compter **deux fois de suite** ! Laisse quelqu'un d'autre écrire **${fmt(expected)}**.`);
    }
    if (n !== expected) {
      c.errors[message.author.id] = (c.errors[message.author.id] || 0) + 1;
      saveSoon();
      return void reject(message, `❌ ${message.author}, tu t'es trompé ! Le prochain nombre est **${fmt(expected)}**.`);
    }
    // Bon nombre (mis à jour tout de suite : deux messages en même temps ne peuvent pas valider le même nombre)
    c.current = n;
    c.lastUserId = message.author.id;
    c.lastMessageId = message.id;
    c.users[message.author.id] = (c.users[message.author.id] || 0) + 1;
    if (n > c.record) c.record = n;
    saveSoon();
    message.react("✅").catch(() => {});
    if (n % 100 === 0) {
      message.react("🎉").catch(() => {});
      if (n % 1000 === 0) message.channel.send({ content: `🎉 **${fmt(n)}** ! Bravo à tout le monde, on continue !`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  });

  // Le dernier bon nombre supprimé ou modifié : le bot le réécrit pour que tout le monde suive
  async function reannounce(c, channel, userId) {
    await channel.send({ content: `**${fmt(c.current)}** — ⚠️ <@${userId}> a supprimé ou modifié son nombre. Le prochain est **${fmt(c.current + 1)}**.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  client.on(Events.MessageDelete, (message) => {
    const c = message.guild && data[message.guild.id];
    if (!c?.enabled || c.lastMessageId !== message.id) return;
    c.lastMessageId = null;
    reannounce(c, message.channel, c.lastUserId).catch(() => {});
  });
  client.on(Events.MessageUpdate, (oldMsg, newMsg) => {
    const c = newMsg.guild && data[newMsg.guild.id];
    if (!c?.enabled || c.lastMessageId !== newMsg.id || newMsg.content == null) return;
    if (parseNumber(newMsg.content) === c.current) return;
    c.lastMessageId = null;
    newMsg.delete().catch(() => {});
  });

  /* ------------------------------------------------------------ réglages */
  function configure(guild, { channelId, enabled, current, allowTwice } = {}) {
    const c = cfg(guild.id);
    if (channelId !== undefined) {
      const ch = guild.channels.cache.get(channelId);
      if (!ch?.isTextBased?.()) throw new Error("Salon introuvable.");
      if (c.channelId !== ch.id) {
        c.lastUserId = null;
        c.lastMessageId = null;
      }
      c.channelId = ch.id;
    }
    if (enabled !== undefined) c.enabled = !!enabled;
    if (c.enabled && !c.channelId) throw new Error("Choisis un salon.");
    if (current !== undefined) {
      const n = Number(current);
      if (!Number.isInteger(n) || n < 0 || n > 1e15) throw new Error("Nombre invalide.");
      c.current = n;
      c.lastUserId = null;
      c.lastMessageId = null;
    }
    if (allowTwice !== undefined) c.allowTwice = !!allowTwice;
    saveNow();
    syncSets();
    return status(guild);
  }
  /** /resetinfini : le compteur repart de 0 (le prochain nombre est 1) et le bot l'annonce dans le salon. */
  async function resetCount(guild, { scores = false, by = null } = {}) {
    const c = cfg(guild.id);
    if (!c.channelId) throw new Error("Le compteur n'a pas encore de salon : /compteur salon.");
    c.current = 0;
    c.lastUserId = null;
    c.lastMessageId = null;
    if (scores) {
      c.users = {};
      c.errors = {};
    }
    saveNow();
    const ch = guild.channels.cache.get(c.channelId);
    await ch
      ?.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0xf0b232)
            .setTitle("🔄 Compteur remis à zéro")
            .setDescription(`On recommence depuis le début !${by ? ` (par <@${by}>)` : ""}\nLe prochain nombre est **1**.${scores ? "\nLe classement a aussi été remis à zéro." : ""}`),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
    logger?.log(guild, { category: "general", level: "warn", title: "Compteur infini remis à zéro", description: `${by ? `<@${by}>` : "Le site"} a remis le compteur à 0${scores ? " (et le classement)" : ""}.` });
    return status(guild);
  }

  function leaderboard(guildId, limit = 10) {
    const c = cfg(guildId);
    return Object.entries(c.users)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([userId, count]) => ({ userId, count, errors: c.errors[userId] || 0 }));
  }
  function status(guild) {
    const c = cfg(guild.id);
    const me = guild.members.me;
    const ch = c.channelId && guild.channels.cache.get(c.channelId);
    return {
      enabled: c.enabled,
      channelId: c.channelId,
      current: c.current,
      next: c.current + 1,
      record: c.record,
      allowTwice: c.allowTwice,
      lastUserId: c.lastUserId,
      canDelete: !!ch && !!ch.permissionsFor(me)?.has(PermissionFlagsBits.ManageMessages),
      lastDeleteError,
      totalErrors: Object.values(c.errors).reduce((a, b) => a + b, 0),
      leaderboard: leaderboard(guild.id),
    };
  }
  async function announce(guild) {
    const c = cfg(guild.id);
    const ch = guild.channels.cache.get(c.channelId);
    await ch
      ?.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle("🔢 Compteur infini")
            .setDescription(
              `Comptez ensemble, un nombre à la fois, **sans fin** !\n\n` +
                `• Écris le nombre suivant : le prochain est **${fmt(c.current + 1)}**.\n` +
                `• Les messages qui ne sont pas des nombres sont supprimés.\n` +
                `• Un mauvais nombre est supprimé (le compte continue).\n` +
                (c.allowTwice ? "" : "• Tu ne peux pas compter deux fois de suite.\n") +
                "• 🎉 tous les 100 !"
            ),
        ],
      })
      .then((m) => {
        // Le message d'explication ne casse pas la suite
        c.lastMessageId = null;
        return m;
      })
      .catch(() => {});
  }

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("compteur")
    .setDescription("Compteur infini : les membres comptent 1, 2, 3… dans un salon")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("salon")
        .setDescription("Activer le compteur dans un salon (staff)")
        .addChannelOption((o) => o.setName("salon").setDescription("Le salon du compteur (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText))
        .addBooleanOption((o) => o.setName("deux_fois_de_suite").setDescription("Autoriser à compter deux fois de suite ? (non par défaut)"))
    )
    .addSubcommand((s) => s.setName("desactiver").setDescription("Désactiver le compteur (staff)"))
    .addSubcommand((s) => s.setName("definir").setDescription("Changer le nombre actuel (staff)").addIntegerOption((o) => o.setName("nombre").setDescription("Le dernier nombre compté (le prochain sera +1)").setRequired(true).setMinValue(0)))
    .addSubcommand((s) => s.setName("statut").setDescription("Où en est le compteur ?"))
    .addSubcommand((s) => s.setName("classement").setDescription("Ceux qui ont le plus compté"));

  const resetDefinition = new SlashCommandBuilder()
    .setName("resetinfini")
    .setDescription("Remettre le compteur infini à 0 (on recommence à 1)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addBooleanOption((o) => o.setName("classement").setDescription("Remettre aussi le classement à zéro ? (non par défaut)"));

  async function handle(interaction) {
    const guild = interaction.guild;
    if (interaction.commandName === "resetinfini") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: "❌ Il faut la permission **Gérer le serveur**.", ephemeral: true });
      try {
        await resetCount(guild, { scores: interaction.options.getBoolean("classement") ?? false, by: interaction.user.id });
        return interaction.reply({ content: `✅ Compteur remis à **0** : le prochain nombre est **1**.`, ephemeral: true });
      } catch (err) {
        return interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
      }
    }
    const sub = interaction.options.getSubcommand();
    const reply = (content, extra = {}) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] }, ...extra });
    try {
      if (sub === "statut") {
        const s = status(guild);
        return reply(`🔢 Compteur ${s.enabled ? `actif dans <#${s.channelId}>` : "désactivé"} · dernier nombre **${fmt(s.current)}** · prochain **${fmt(s.next)}** · record **${fmt(s.record)}**${s.enabled && !s.canDelete ? "\n⚠️ Il me manque « Gérer les messages » dans ce salon pour supprimer les erreurs." : ""}`);
      }
      if (sub === "classement") {
        const top = leaderboard(guild.id);
        const medals = ["🥇", "🥈", "🥉"];
        return interaction.reply({
          embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle("🔢 Classement du compteur").setDescription(top.length ? top.map((x, i) => `${medals[i] ?? `**${i + 1}.**`} <@${x.userId}> — **${fmt(x.count)}** nombre${x.count > 1 ? "s" : ""}${x.errors ? ` · ${fmt(x.errors)} erreur${x.errors > 1 ? "s" : ""}` : ""}`).join("\n") : "Personne n'a encore compté.")],
          allowedMentions: { parse: [] },
        });
      }
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) return reply("❌ Il faut la permission **Gérer le serveur**.");
      if (sub === "desactiver") {
        configure(guild, { enabled: false });
        return reply("⏸️ Compteur désactivé.");
      }
      if (sub === "definir") {
        const s = configure(guild, { current: interaction.options.getInteger("nombre", true) });
        return reply(`✅ Dernier nombre : **${fmt(s.current)}**. Le prochain est **${fmt(s.next)}**.`);
      }
      const ch = interaction.options.getChannel("salon") ?? interaction.channel;
      const twice = interaction.options.getBoolean("deux_fois_de_suite");
      const s = configure(guild, { channelId: ch.id, enabled: true, allowTwice: twice ?? undefined });
      await announce(guild);
      return reply(`✅ Compteur actif dans ${ch} : le prochain nombre est **${fmt(s.next)}**.${s.canDelete ? "" : "\n⚠️ Donne-moi « Gérer les messages » dans ce salon pour que je supprime les erreurs."}`);
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition, resetDefinition],
    handles: (name) => name === "compteur" || name === "resetinfini",
    handle,
    helpCategory: "communaute",
    helpAfter: "quiz",
    flush: () => timer && saveNow(),
    compteur: { status, configure, announce, resetCount, resetScores: (guildId) => ((cfg(guildId).users = {}), (cfg(guildId).errors = {}), saveNow()) },
  };
};
