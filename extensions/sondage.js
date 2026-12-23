/*
 * Sondages : 2 à 10 choix, une durée au choix, vote par boutons.
 *
 *   /sondage creer question:… duree:1h choix1:… choix2:… [choix3…choix10] [salon] [plusieurs_choix]
 *   /sondage terminer message_id:…     /sondage liste
 *
 *  - un vote par personne (recliquer retire le vote, cliquer ailleurs le change) ;
 *    avec « plusieurs_choix », on peut cocher plusieurs réponses ;
 *  - résultats en direct (barres et %), puis à la fin : boutons désactivés, gagnant annoncé ;
 *  - les sondages en cours reprennent après un redémarrage du bot.
 *
 * Données : data/sondages.json → { messageId: { guildId, channelId, question, choices, votes: { userId: [i] },
 *                                             multi, endsAt, ended, authorId, createdAt } }
 */
const fs = require("fs");
const path = require("path");

const MIN_MS = 60e3;
const MAX_MS = 30 * 864e5;
const LETTERS = ["🇦", "🇧", "🇨", "🇩", "🇪", "🇫", "🇬", "🇭", "🇮", "🇯"];

function parseDuration(text) {
  const units = { s: 1e3, m: 6e4, min: 6e4, h: 36e5, j: 864e5, d: 864e5, sem: 6048e5, w: 6048e5 };
  const t = String(text || "").toLowerCase().replace(/\s+/g, "");
  const re = /(\d+)(min|sem|[smhjdw])/g;
  let total = 0;
  let consumed = "";
  let m;
  while ((m = re.exec(t))) {
    total += Number(m[1]) * units[m[2]];
    consumed += m[0];
  }
  return consumed && consumed.length === t.length ? total : 0;
}

module.exports = function sondage({ client, discord, dataDir, logger }) {
  const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType, Events } = discord;
  const FILE = path.join(dataDir, "sondages.json");
  let polls = {};
  try {
    polls = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    polls = {};
  }
  let saveTimer = null;
  const saveNow = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    // On ne garde que les 200 derniers sondages terminés
    const ended = Object.entries(polls).filter(([, p]) => p.ended).sort((a, b) => b[1].endsAt - a[1].endsAt);
    for (const [id] of ended.slice(200)) delete polls[id];
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(polls));
  };
  const saveSoon = () => {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 2000);
  };

  /* ------------------------------------------------------------ calculs */
  function tally(p) {
    const counts = p.choices.map(() => 0);
    for (const list of Object.values(p.votes)) for (const i of list) if (counts[i] != null) counts[i]++;
    const voters = Object.keys(p.votes).length;
    const totalVotes = counts.reduce((a, b) => a + b, 0);
    const max = Math.max(0, ...counts);
    const winners = max ? counts.map((c, i) => (c === max ? i : -1)).filter((i) => i >= 0) : [];
    return { counts, voters, totalVotes, winners };
  }
  const bar = (pct) => {
    const full = Math.round(pct / 10);
    return "▰".repeat(full) + "▱".repeat(10 - full);
  };
  const fmtDuration = (ms) => {
    const m = Math.round(ms / 6e4);
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    const mn = m % 60;
    return [d && `${d} j`, h && `${h} h`, mn && `${mn} min`].filter(Boolean).join(" ") || "moins d'une minute";
  };

  function embedOf(p) {
    const t = tally(p);
    const lines = p.choices.map((c, i) => {
      const pct = t.totalVotes ? Math.round((t.counts[i] / t.totalVotes) * 100) : 0;
      const win = p.ended && t.winners.includes(i) ? " 🏆" : "";
      return `${LETTERS[i]} **${c}**${win}\n\`${bar(pct)}\` ${pct} % · ${t.counts[i]} vote${t.counts[i] > 1 ? "s" : ""}`;
    });
    const e = new EmbedBuilder()
      .setColor(p.ended ? 0x2ecc71 : 0x5865f2)
      .setTitle(`📊 ${p.question}`.slice(0, 256))
      .setDescription(lines.join("\n\n").slice(0, 4000))
      .setFooter({ text: `${t.voters} votant${t.voters > 1 ? "s" : ""}${p.multi ? " · plusieurs choix possibles" : " · un seul choix"}` });
    if (p.ended) {
      const result = !t.totalVotes ? "Aucun vote." : t.winners.length > 1 ? `Égalité : ${t.winners.map((i) => `**${p.choices[i]}**`).join(", ")}` : `Gagnant : **${p.choices[t.winners[0]]}**`;
      e.addFields({ name: "✅ Sondage terminé", value: `${result}\nTerminé <t:${Math.floor(p.endsAt / 1000)}:R>` });
    } else {
      e.addFields({ name: "⏳ Fin", value: `<t:${Math.floor(p.endsAt / 1000)}:R> (<t:${Math.floor(p.endsAt / 1000)}:f>)` });
    }
    return e;
  }
  function rowsOf(p, messageId) {
    const t = tally(p);
    const rows = [];
    for (let r = 0; r < Math.ceil(p.choices.length / 5); r++) {
      rows.push(
        new ActionRowBuilder().addComponents(
          p.choices.slice(r * 5, r * 5 + 5).map((c, k) => {
            const i = r * 5 + k;
            return new ButtonBuilder()
              .setCustomId(`sondage:${i}`)
              .setEmoji(LETTERS[i])
              .setLabel(`${c.slice(0, 60)} · ${t.counts[i]}`)
              .setStyle(p.ended && t.winners.includes(i) ? ButtonStyle.Success : ButtonStyle.Secondary)
              .setDisabled(!!p.ended);
          })
        )
      );
    }
    return rows;
  }

  /* ------------------------------------------------------------ minuteurs */
  const timers = new Map();
  function schedule(messageId) {
    const p = polls[messageId];
    clearTimeout(timers.get(messageId));
    if (!p || p.ended) return;
    const delay = Math.min(Math.max(p.endsAt - Date.now(), 0), 2 ** 31 - 1);
    const t = setTimeout(() => {
      if (Date.now() < p.endsAt) return schedule(messageId);
      if (!client.isReady()) return setTimeout(() => schedule(messageId), 60e3);
      finish(messageId).catch((err) => console.error("📊 Sondage : fin impossible :", err.message));
    }, delay);
    t.unref?.();
    timers.set(messageId, t);
  }
  const startAll = () => Object.keys(polls).forEach(schedule);
  if (client.isReady?.()) startAll();
  else client.once(Events.ClientReady, startAll);

  // Mise à jour du message, groupée (beaucoup de votes en même temps)
  const pendingEdits = new Map();
  function refreshSoon(messageId) {
    if (pendingEdits.has(messageId)) return;
    pendingEdits.set(
      messageId,
      setTimeout(async () => {
        pendingEdits.delete(messageId);
        const p = polls[messageId];
        if (!p) return;
        const ch = client.channels.cache.get(p.channelId) || (await client.channels.fetch(p.channelId).catch(() => null));
        const msg = await ch?.messages.fetch(messageId).catch(() => null);
        await msg?.edit({ embeds: [embedOf(p)], components: rowsOf(p, messageId) }).catch(() => {});
      }, 1500)
    );
  }

  /* ------------------------------------------------------------ actions */
  async function create(guild, { channelId, question, choices, durationMs, multi, authorId }) {
    question = String(question || "").trim();
    choices = (choices || []).map((c) => String(c || "").trim()).filter(Boolean);
    if (!question) throw new Error("Écris une question.");
    if (question.length > 240) throw new Error("La question est trop longue (240 caractères max).");
    if (choices.length < 2) throw new Error("Il faut au moins 2 choix.");
    if (choices.length > 10) throw new Error("10 choix maximum.");
    if (choices.some((c) => c.length > 80)) throw new Error("Un choix est trop long (80 caractères max).");
    if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) throw new Error("Deux choix sont identiques.");
    if (!(durationMs >= MIN_MS)) throw new Error("Durée invalide : au moins 1 minute (exemples : 30m, 2h, 1j, 1j12h).");
    if (durationMs > MAX_MS) throw new Error("30 jours maximum.");
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isTextBased?.()) throw new Error("Salon introuvable.");
    const p = { guildId: guild.id, channelId: channel.id, question, choices, votes: {}, multi: !!multi, endsAt: Date.now() + durationMs, ended: false, authorId: authorId || null, createdAt: Date.now() };
    const msg = await channel.send({ embeds: [embedOf(p)], components: rowsOf(p) });
    polls[msg.id] = p;
    saveNow();
    schedule(msg.id);
    logger?.log(guild, { category: "general", title: "Sondage lancé", description: `**${question}** dans ${channel} · fin <t:${Math.floor(p.endsAt / 1000)}:R>${authorId ? ` · par <@${authorId}>` : ""}` });
    return { messageId: msg.id, url: msg.url };
  }

  async function finish(messageId) {
    const p = polls[messageId];
    if (!p) throw new Error("Sondage introuvable.");
    if (p.ended) throw new Error("Ce sondage est déjà terminé.");
    p.ended = true;
    p.endsAt = Math.min(p.endsAt, Date.now());
    clearTimeout(timers.get(messageId));
    saveNow();
    const ch = client.channels.cache.get(p.channelId) || (await client.channels.fetch(p.channelId).catch(() => null));
    const msg = await ch?.messages.fetch(messageId).catch(() => null);
    await msg?.edit({ embeds: [embedOf(p)], components: rowsOf(p) }).catch(() => {});
    const t = tally(p);
    const result = !t.totalVotes ? "personne n'a voté." : t.winners.length > 1 ? `égalité entre ${t.winners.map((i) => `**${p.choices[i]}**`).join(" et ")} (${t.counts[t.winners[0]]} vote${t.counts[t.winners[0]] > 1 ? "s" : ""} chacun).` : `**${p.choices[t.winners[0]]}** gagne avec ${t.counts[t.winners[0]]} vote${t.counts[t.winners[0]] > 1 ? "s" : ""} sur ${t.totalVotes}.`;
    await ch
      ?.send({ content: `📊 Sondage terminé : **${p.question}**\n➡️ ${result}`, reply: msg ? { messageReference: messageId, failIfNotExists: false } : undefined, allowedMentions: { parse: [] } })
      .catch(() => {});
    return { ...summary(messageId) };
  }

  function summary(messageId) {
    const p = polls[messageId];
    const t = tally(p);
    return {
      messageId,
      channelId: p.channelId,
      question: p.question,
      choices: p.choices.map((c, i) => ({ label: c, votes: t.counts[i], winner: p.ended && t.winners.includes(i) })),
      voters: t.voters,
      totalVotes: t.totalVotes,
      multi: p.multi,
      endsAt: p.endsAt,
      ended: p.ended,
      authorId: p.authorId,
      url: `https://discord.com/channels/${p.guildId}/${p.channelId}/${messageId}`,
    };
  }
  function list(guildId) {
    return Object.entries(polls)
      .filter(([, p]) => p.guildId === guildId)
      .sort(([, a], [, b]) => Number(a.ended) - Number(b.ended) || (a.ended ? b.endsAt - a.endsAt : a.endsAt - b.endsAt))
      .slice(0, 30)
      .map(([id]) => summary(id));
  }

  /* ------------------------------------------------------------ votes */
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || !interaction.customId.startsWith("sondage:")) return;
    const p = polls[interaction.message.id];
    if (!p) return interaction.reply({ content: "Ce sondage n'existe plus.", ephemeral: true }).catch(() => {});
    if (p.ended) return interaction.reply({ content: "Ce sondage est terminé.", ephemeral: true }).catch(() => {});
    const i = Number(interaction.customId.split(":")[1]);
    if (!(i >= 0 && i < p.choices.length)) return;
    const uid = interaction.user.id;
    const mine = new Set(p.votes[uid] || []);
    let text;
    if (mine.has(i)) {
      mine.delete(i);
      text = `Vote retiré pour **${p.choices[i]}**.`;
    } else {
      if (!p.multi) mine.clear();
      mine.add(i);
      text = `✅ Tu as voté **${p.choices[i]}**.`;
    }
    if (mine.size) p.votes[uid] = [...mine].sort((a, b) => a - b);
    else delete p.votes[uid];
    saveSoon();
    if (p.multi && mine.size > 1) text += `\nTes choix : ${[...mine].map((k) => `**${p.choices[k]}**`).join(", ")}`;
    await interaction.reply({ content: text, ephemeral: true }).catch(() => {});
    refreshSoon(interaction.message.id);
  });

  client.on(Events.MessageDelete, (m) => {
    if (!polls[m.id]) return;
    clearTimeout(timers.get(m.id));
    delete polls[m.id];
    saveSoon();
  });

  /* ------------------------------------------------------------ commande */
  const definition = (() => {
    const b = new SlashCommandBuilder().setName("sondage").setDescription("Faire un sondage avec plusieurs choix et une durée").setDMPermission(false);
    b.addSubcommand((s) => {
      s.setName("creer")
        .setDescription("Créer un sondage (2 à 10 choix)")
        .addStringOption((o) => o.setName("question").setDescription("La question du sondage").setRequired(true).setMaxLength(240))
        .addStringOption((o) => o.setName("duree").setDescription("Durée : 30m, 2h, 1j, 1j12h… (1 min à 30 jours)").setRequired(true))
        .addStringOption((o) => o.setName("choix1").setDescription("Choix 1").setRequired(true).setMaxLength(80))
        .addStringOption((o) => o.setName("choix2").setDescription("Choix 2").setRequired(true).setMaxLength(80));
      for (let i = 3; i <= 10; i++) s.addStringOption((o) => o.setName(`choix${i}`).setDescription(`Choix ${i} (facultatif)`).setMaxLength(80));
      s.addChannelOption((o) => o.setName("salon").setDescription("Où poster le sondage (par défaut : ici)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));
      s.addBooleanOption((o) => o.setName("plusieurs_choix").setDescription("Autoriser à voter pour plusieurs choix ? (non par défaut)"));
      return s;
    });
    b.addSubcommand((s) => s.setName("terminer").setDescription("Terminer un sondage maintenant").addStringOption((o) => o.setName("message_id").setDescription("ID du message du sondage").setRequired(true)));
    b.addSubcommand((s) => s.setName("liste").setDescription("Les sondages en cours"));
    return b;
  })();

  async function handle(interaction) {
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const reply = (content) => interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } });
    const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
    if (sub === "liste") {
      const active = list(guild.id).filter((x) => !x.ended);
      return reply(active.length ? active.map((x) => `📊 **${x.question}** — ${x.voters} votant(s) · fin <t:${Math.floor(x.endsAt / 1000)}:R> · [voir](${x.url}) · \`${x.messageId}\``).join("\n").slice(0, 1900) : "Aucun sondage en cours.");
    }
    if (!canManage) return reply("❌ Il faut la permission **Gérer les messages** pour ça.");
    try {
      if (sub === "terminer") {
        const id = interaction.options.getString("message_id", true).trim();
        const p = polls[id];
        if (!p || p.guildId !== guild.id) return reply("❌ Sondage introuvable sur ce serveur.");
        await finish(id);
        return reply("✅ Sondage terminé, résultats publiés.");
      }
      const durationMs = parseDuration(interaction.options.getString("duree", true));
      const choices = [];
      for (let i = 1; i <= 10; i++) choices.push(interaction.options.getString(`choix${i}`));
      const channel = interaction.options.getChannel("salon") ?? interaction.channel;
      const r = await create(guild, { channelId: channel.id, question: interaction.options.getString("question", true), choices, durationMs, multi: interaction.options.getBoolean("plusieurs_choix") ?? false, authorId: interaction.user.id });
      return reply(`✅ Sondage posté dans ${channel} pour **${fmtDuration(durationMs)}** : ${r.url}`);
    } catch (err) {
      return reply(`❌ ${err.message}`);
    }
  }

  return {
    definitions: [definition],
    handles: (name) => name === "sondage",
    handle,
    helpCategory: "communaute",
    helpAfter: "giveaway",
    flush: () => saveTimer && saveNow(),
    sondage: { create, finish, list, parseDuration },
  };
};
module.exports.parseDuration = parseDuration;
