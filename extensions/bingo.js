/*
 * Bingo : l'organisateur choisit un nombre secret, les membres écrivent des nombres dans le
 * salon. Le premier qui écrit le bon nombre gagne : un ticket s'ouvre avec lui et l'organisateur.
 *
 *   /bingo lancer nombre:42 [min:1] [max:100] [lot] [salon] [indices] [lent]
 *   /bingo arreter [salon]   arrête la partie et révèle le nombre
 *   /bingo voir              les parties en cours (avec le nombre secret, visible par toi seul)
 *
 * Une partie par salon. Elle continue après un redémarrage du bot.
 * Pendant la partie, l'anti-spam ne compte pas les messages du salon (on écrit vite au bingo).
 *
 * Données : data/bingo.json → { channelId: { guildId, number, min, max, prize, hostId, startedAt,
 *                                            messageId, guesses, hints, slowmode, previousSlowmode } }
 *           data/bingo-historique.json → [ parties terminées, les plus récentes d'abord (100 max) ]
 */
const fs = require("fs");
const path = require("path");

const MAX_RANGE = 1_000_000;
const COLOR_OPEN = 0xf0b232;
const COLOR_WON = 0x2ecc71;
const COLOR_STOP = 0x80848e;

module.exports = function bingo({ client, discord, dataDir, logger, tickets }) {
  const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, Events, ChannelType } = discord;
  const FILE = path.join(dataDir, "bingo.json");
  let games = {};
  try {
    games = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    games = {};
  }
  const HISTORY_FILE = path.join(dataDir, "bingo-historique.json");
  let history = [];
  try {
    history = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  } catch {
    history = [];
  }
  /** Garde la trace d'une partie terminée (gagnée ou arrêtée). */
  function remember(g, extra) {
    history.unshift({ ...g, endedAt: Date.now(), ...extra });
    history = history.slice(0, 100);
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
  }

  // Salons en partie : lus par l'anti-spam du bot (voir outils/ajouter-panel.js)
  const active = new Set(Object.keys(games));
  globalThis.__bingoSalons = active;
  let saveTimer = null;
  const saveNow = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(games, null, 2));
  };
  // Les essais arrivent vite : on n'écrit le fichier qu'une fois toutes les 5 s pour eux
  const saveSoon = () => {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 5000);
  };

  const fmt = (n) => Number(n).toLocaleString("fr-FR");
  const since = (ms) => {
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
  };

  function openEmbed(g, hostName) {
    return new EmbedBuilder()
      .setColor(COLOR_OPEN)
      .setTitle("🎱 BINGO !")
      .setDescription(
        `J'ai choisi un nombre entre **${fmt(g.min)}** et **${fmt(g.max)}**.\n` +
          `Écris un nombre dans ce salon : le **premier** qui trouve le bon gagne${g.prize ? ` :\n## ${g.prize}` : " !"}` +
          (g.hints ? "\n\n-# Indices : ⬆️ c'est plus, ⬇️ c'est moins." : "") +
          (g.slowmode ? `\n-# Un essai toutes les ${g.slowmode} s.` : "")
      )
      .setFooter({ text: `Lancé par ${hostName} · un seul gagnant` })
      .setTimestamp(g.startedAt);
  }

  async function editStart(g, embed) {
    if (!g.messageId) return;
    const channel = client.channels.cache.get(g.channelId);
    await channel?.messages.edit(g.messageId, { embeds: [embed] }).catch(() => {});
  }

  async function restoreSlowmode(channel, g) {
    if (g.slowmode && channel?.setRateLimitPerUser) await channel.setRateLimitPerUser(g.previousSlowmode || 0, "Fin du bingo").catch(() => {});
  }

  /** Lance une partie. `host` = membre qui organise (il est ajouté au ticket du gagnant). */
  async function start(channel, host, { number, min = 1, max = 100, prize = null, hints = false, slowmode = 0 }) {
    if (!channel?.isTextBased?.() || !channel.guild) throw new Error("Choisis un salon textuel du serveur.");
    if (games[channel.id]) throw new Error(`Une partie est déjà en cours dans ${channel}. Arrête-la avec /bingo arreter.`);
    if (![number, min, max].every(Number.isInteger)) throw new Error("Les nombres doivent être entiers.");
    if (min >= max) throw new Error("Le minimum doit être plus petit que le maximum.");
    if (max - min > MAX_RANGE) throw new Error(`L'écart entre le minimum et le maximum est limité à ${fmt(MAX_RANGE)}.`);
    if (number < min || number > max) throw new Error(`Le nombre secret doit être entre ${fmt(min)} et ${fmt(max)}.`);
    const me = channel.guild.members.me;
    if (!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
      throw new Error(`Je ne peux pas écrire dans ${channel}.`);
    }
    if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) throw new Error("Il me faut la permission « Gérer les salons » pour ouvrir le ticket du gagnant.");
    const g = {
      guildId: channel.guild.id,
      channelId: channel.id,
      number,
      min,
      max,
      prize: prize ? String(prize).replace(/\s+/g, " ").trim().slice(0, 200) || null : null,
      hostId: host.id,
      startedAt: Date.now(),
      messageId: null,
      guesses: 0,
      hints: !!hints,
      slowmode: Math.max(0, Math.min(60, Math.round(slowmode || 0))),
      previousSlowmode: channel.rateLimitPerUser || 0,
    };
    games[channel.id] = g;
    active.add(channel.id);
    try {
      const msg = await channel.send({ embeds: [openEmbed(g, host.displayName ?? host.user?.username ?? "le staff")], allowedMentions: { parse: [] } });
      g.messageId = msg.id;
    } catch (err) {
      delete games[channel.id];
      active.delete(channel.id);
      throw new Error(`Impossible de poster le bingo : ${err.message}`);
    }
    if (g.slowmode) await channel.setRateLimitPerUser(g.slowmode, "Bingo").catch(() => {});
    saveNow();
    logger.log(channel.guild, {
      category: "giveaway",
      title: "Bingo lancé",
      description: `${channel} · nombre entre ${fmt(min)} et ${fmt(max)}${g.prize ? `\nLot : **${g.prize}**` : ""}\nLancé par <@${host.id}>`,
    });
    console.log(`🎱 Bingo lancé sur ${channel.guild.name} (#${channel.name}), entre ${min} et ${max}`);
    return g;
  }

  /** Arrête une partie sans gagnant. */
  async function stop(channelId, by) {
    const g = games[channelId];
    if (!g) throw new Error("Aucune partie en cours dans ce salon.");
    delete games[channelId];
    active.delete(channelId);
    saveNow();
    remember(g, { result: "arrete", stoppedBy: by?.id ?? null });
    const channel = client.channels.cache.get(channelId);
    await restoreSlowmode(channel, g);
    await editStart(
      g,
      new EmbedBuilder()
        .setColor(COLOR_STOP)
        .setTitle("🎱 Bingo arrêté")
        .setDescription(`Personne n'a trouvé. Le nombre était **${fmt(g.number)}**.${g.prize ? `\nLot : ${g.prize}` : ""}`)
        .setTimestamp()
    );
    await channel?.send({ content: `🛑 Bingo arrêté. Le nombre était **${fmt(g.number)}** (${fmt(g.guesses)} essai${g.guesses > 1 ? "s" : ""}).`, allowedMentions: { parse: [] } }).catch(() => {});
    if (channel?.guild) logger.log(channel.guild, { category: "giveaway", title: "Bingo arrêté", description: `${channel} — le nombre était **${fmt(g.number)}**${by ? `\nArrêté par ${by}` : ""}` });
    return g;
  }

  /* ------------------------------------------------------------ les essais */
  client.on(Events.MessageCreate, async (message) => {
    const g = games[message.channelId];
    if (!g || !message.guild || message.author.bot || message.webhookId) return;
    const text = message.content.replace(/[\s\u202f]/g, ""); // « 1 000 » = 1000
    if (!/^\d{1,9}$/.test(text)) return;
    const n = Number(text);
    if (n < g.min || n > g.max) return;
    if (message.author.id === g.hostId) return; // l'organisateur connaît le nombre
    g.guesses++;
    if (n !== g.number) {
      saveSoon();
      if (g.hints) message.react(n < g.number ? "⬆️" : "⬇️").catch(() => {});
      return;
    }
    // Trouvé ! La partie est fermée tout de suite : impossible d'avoir deux gagnants
    delete games[message.channelId];
    active.delete(message.channelId);
    saveNow();
    const elapsed = Date.now() - g.startedAt;
    message.react("🎉").catch(() => {});
    const channel = message.channel;
    await restoreSlowmode(channel, g);
    await editStart(
      g,
      new EmbedBuilder()
        .setColor(COLOR_WON)
        .setTitle("🎱 Bingo terminé !")
        .setDescription(`Le nombre était **${fmt(g.number)}**.\n🏆 Trouvé par ${message.author} en **${since(elapsed)}** (${fmt(g.guesses)} essai${g.guesses > 1 ? "s" : ""})${g.prize ? `\nLot : **${g.prize}**` : ""}`)
        .setTimestamp()
    );
    let ticket = null;
    try {
      if (!tickets?.openTicketFor) throw new Error("système de tickets indisponible");
      ticket = await tickets.openTicketFor(message.guild, message.author, {
        reason: `Bingo gagné : nombre ${g.number}${g.prize ? ` — lot : ${g.prize}` : ""}`,
        members: [g.hostId],
        title: "🎱 Bingo gagné !",
        description:
          `Bravo ${message.author}, tu as trouvé le nombre **${fmt(g.number)}** dans ${channel} en **${since(elapsed)}** !\n` +
          (g.prize ? `\n**Lot :** ${g.prize}\n` : "") +
          `\n<@${g.hostId}> va s'occuper de toi ici.`,
      });
    } catch (err) {
      console.error("Bingo : ticket impossible :", err.message);
    }
    remember(g, { result: "gagne", winnerId: message.author.id, winningMessageId: message.id, elapsedMs: elapsed, ticketId: ticket?.id ?? null });
    await channel
      .send({
        content:
          `🎉 **BINGO !** ${message.author} a trouvé le nombre **${fmt(g.number)}** en ${since(elapsed)} !` +
          (ticket ? `\n🎫 Un ticket est ouvert avec l'organisateur : ${ticket}` : `\n⚠️ Je n'ai pas pu ouvrir le ticket : <@${g.hostId}>, contacte le gagnant.`),
        allowedMentions: { users: ticket ? [message.author.id] : [message.author.id, g.hostId] },
      })
      .catch(() => {});
    logger.log(message.guild, {
      category: "giveaway",
      level: "ok",
      title: "Bingo gagné",
      description: `${message.author} a trouvé **${fmt(g.number)}** dans ${channel} (${fmt(g.guesses)} essais, ${since(elapsed)})${g.prize ? `\nLot : **${g.prize}**` : ""}${ticket ? `\nTicket : ${ticket}` : "\n⚠️ Ticket non ouvert"}`,
      user: message.author,
    });
  });

  // Salon supprimé : la partie disparaît avec lui
  client.on(Events.ChannelDelete, (channel) => {
    if (!games[channel.id]) return;
    delete games[channel.id];
    active.delete(channel.id);
    saveNow();
  });

  /* ------------------------------------------------------------ commande */
  const definition = new SlashCommandBuilder()
    .setName("bingo")
    .setDescription("Bingo : le premier qui écrit le bon nombre gagne (un ticket s'ouvre avec toi)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("lancer")
        .setDescription("Lancer un bingo avec ton nombre secret")
        .addIntegerOption((o) => o.setName("nombre").setDescription("Le nombre secret à trouver").setRequired(true).setMinValue(0).setMaxValue(999999999))
        .addIntegerOption((o) => o.setName("min").setDescription("Plus petit nombre possible (défaut 1)").setMinValue(0).setMaxValue(999999999))
        .addIntegerOption((o) => o.setName("max").setDescription("Plus grand nombre possible (défaut 100)").setMinValue(1).setMaxValue(999999999))
        .addStringOption((o) => o.setName("lot").setDescription("Ce que gagne le gagnant (facultatif)").setMaxLength(200))
        .addChannelOption((o) => o.setName("salon").setDescription("Salon du bingo (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addBooleanOption((o) => o.setName("indices").setDescription("Réagir ⬆️ / ⬇️ aux mauvais nombres ? (non par défaut)"))
        .addIntegerOption((o) => o.setName("lent").setDescription("Secondes entre deux essais d'un membre (0 à 60, défaut 0)").setMinValue(0).setMaxValue(60))
    )
    .addSubcommand((s) =>
      s
        .setName("arreter")
        .setDescription("Arrêter le bingo et révéler le nombre")
        .addChannelOption((o) => o.setName("salon").setDescription("Salon du bingo (par défaut : celui-ci)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((s) => s.setName("voir").setDescription("Voir les bingos en cours (avec le nombre secret, visible par toi seul)"));

  const listOf = (guildId) =>
    Object.values(games)
      .filter((g) => g.guildId === guildId)
      .sort((a, b) => a.startedAt - b.startedAt);

  async function handle(interaction) {
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
    if (sub === "voir") {
      const list = listOf(interaction.guild.id);
      if (!list.length) return reply("Aucun bingo en cours.");
      return reply(list.map((g) => `🎱 <#${g.channelId}> — nombre **${fmt(g.number)}** (entre ${fmt(g.min)} et ${fmt(g.max)}) · ${fmt(g.guesses)} essai(s) · depuis ${since(Date.now() - g.startedAt)}`).join("\n"));
    }
    const channel = interaction.options.getChannel("salon") ?? interaction.channel;
    if (sub === "arreter") {
      try {
        await stop(channel.id, interaction.user);
        return reply(`🛑 Bingo arrêté dans ${channel}.`);
      } catch (err) {
        return reply(`❌ ${err.message}`);
      }
    }
    try {
      const g = await start(channel, interaction.member, {
        number: interaction.options.getInteger("nombre", true),
        min: interaction.options.getInteger("min") ?? 1,
        max: interaction.options.getInteger("max") ?? 100,
        prize: interaction.options.getString("lot"),
        hints: interaction.options.getBoolean("indices") ?? false,
        slowmode: interaction.options.getInteger("lent") ?? 0,
      });
      return reply(`✅ Bingo lancé dans ${channel} ! Nombre secret : **${fmt(g.number)}** (entre ${fmt(g.min)} et ${fmt(g.max)}).\nDès que quelqu'un le trouve, un ticket s'ouvre avec toi et le gagnant.`);
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "bingo",
    handle,
    helpCategory: "communaute",
    helpAfter: "pluiedrop",
    flush: () => saveTimer && saveNow(),
    bingo: {
      list: listOf,
      history: (guildId, limit = 20) => history.filter((x) => x.guildId === guildId).slice(0, limit),
      start,
      stop,
    },
  };
};
