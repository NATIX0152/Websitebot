/*
 * Bouton « Check » sous l'annonce des gagnants d'un giveaway (fin ou reroll).
 * Seuls les administrateurs peuvent cliquer ; le résultat est visible par tout le monde. Pour chaque gagnant :
 *   - en vocal ou non, dans quel salon, et depuis combien de temps ;
 *   - si le salon vocal est public (visible et rejoignable par @everyone) ;
 *   - s'il a « /akira » dans son statut personnalisé.
 *
 * L'heure d'arrivée en vocal est notée par cette extension (data/vocal-arrivees.json),
 * pour la garder après un redémarrage du bot.
 */
const fs = require("fs");
const path = require("path");

module.exports = function giveawayCheck({ client, discord, dataDir }) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits, Events } = discord;
  const FILE = path.join(dataDir, "vocal-arrivees.json");
  // "guildId:userId" → { channelId, since }
  let joins = {};
  try {
    joins = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    joins = {};
  }
  let timer = null;
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(joins));
  };
  const saveSoon = () => {
    if (!timer) timer = setTimeout(saveNow, 5000);
  };

  // Arrivées / départs / changements de salon
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const key = `${newState.guild.id}:${newState.id}`;
    if (!newState.channelId) delete joins[key];
    else if (!joins[key]) joins[key] = { channelId: newState.channelId, since: Date.now() };
    else joins[key].channelId = newState.channelId; // changer de salon ne remet pas le compteur à zéro
    saveSoon();
  });
  // Au démarrage : on garde les arrivées des gens encore en vocal, on note les autres « depuis maintenant »
  const syncAtStart = () => {
    const seen = new Set();
    for (const guild of client.guilds.cache.values()) {
      for (const st of guild.voiceStates.cache.values()) {
        if (!st.channelId) continue;
        const key = `${guild.id}:${st.id}`;
        seen.add(key);
        if (!joins[key]) joins[key] = { channelId: st.channelId, since: Date.now(), approx: true };
      }
    }
    for (const key of Object.keys(joins)) if (!seen.has(key)) delete joins[key];
    saveNow();
  };
  if (client.isReady?.()) syncAtStart();
  else client.once(Events.ClientReady, syncAtStart);

  const human = (ms) => {
    const m = Math.floor(ms / 6e4);
    if (m < 1) return "moins d'une minute";
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    const mn = m % 60;
    return [d && `${d} j`, h && `${h} h`, mn && `${mn} min`].filter(Boolean).join(" ");
  };
  // Même règle que le rôle soutien : « /akira » dans le statut personnalisé, majuscules ou non
  const statusText = (member) => member.presence?.activities?.find((a) => a.type === 4)?.state ?? null;
  const hasAkira = (member) => (statusText(member) ?? "").toLowerCase().includes("/akira");

  /** Vérifie une liste de membres. Renvoie des objets simples (aussi utilisés par le site). */
  async function check(guild, userIds) {
    const out = [];
    for (const id of [...new Set(userIds)].slice(0, 25)) {
      const member = await guild.members.fetch(id).catch(() => null);
      if (!member) {
        out.push({ userId: id, present: false });
        continue;
      }
      const vs = guild.voiceStates.cache.get(id);
      const ch = vs?.channel ?? null;
      const everyone = guild.roles.everyone;
      const isPublic = ch ? ch.permissionsFor(everyone)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect]) ?? false : null;
      const j = joins[`${guild.id}:${id}`];
      out.push({
        userId: id,
        present: true,
        name: member.displayName,
        inVoice: !!ch,
        channelId: ch?.id ?? null,
        channelName: ch?.name ?? null,
        publicVoice: isPublic,
        since: ch && j ? j.since : null,
        sinceApprox: !!j?.approx,
        durationMs: ch && j ? Date.now() - j.since : null,
        muted: !!(vs?.selfMute || vs?.serverMute),
        deafened: !!(vs?.selfDeaf || vs?.serverDeaf),
        akira: hasAkira(member),
        status: member.presence?.status ?? "offline",
        customStatus: statusText(member),
      });
    }
    return out;
  }

  function embedOf(results) {
    const e = new EmbedBuilder().setColor(0x5865f2).setTitle("🔎 Check des gagnants").setTimestamp();
    if (!results.length) return e.setDescription("Aucun gagnant à vérifier.");
    for (const r of results) {
      if (!r.present) {
        e.addFields({ name: "❓ Membre parti", value: `<@${r.userId}> n'est plus sur le serveur.` });
        continue;
      }
      const lines = [];
      if (r.inVoice) {
        lines.push(`🎙️ En vocal dans <#${r.channelId}> depuis **${r.durationMs != null ? human(r.durationMs) : "?"}**${r.sinceApprox ? " (au moins, depuis le démarrage du bot)" : ""}${r.muted ? " · 🔇 micro coupé" : ""}${r.deafened ? " · 🎧 sourdine" : ""}`);
        lines.push(r.publicVoice ? "🌍 Vocal **public** ✅" : "🔒 Vocal **privé** ❌");
      } else {
        lines.push("🎙️ **Pas en vocal** ❌");
        lines.push("🌍 Vocal public : —");
      }
      lines.push(r.akira ? "🏷️ **/Akira** dans le statut ✅" : `🏷️ **/Akira** absent du statut ❌${r.customStatus ? ` (statut : « ${r.customStatus.slice(0, 80)} »)` : r.status === "offline" ? " (hors ligne ou invisible)" : ""}`);
      const ok = r.inVoice && r.publicVoice && r.akira;
      e.addFields({ name: `${ok ? "✅" : "⚠️"} ${r.name}`, value: `<@${r.userId}>\n${lines.join("\n")}` });
    }
    return e;
  }

  const row = () => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("gwcheck").setLabel("Check").setEmoji("🔎").setStyle(ButtonStyle.Secondary));

  // Ajoute le bouton sous l'annonce des gagnants (fin du giveaway et reroll)
  client.on(Events.MessageCreate, (message) => {
    if (message.author.id !== client.user?.id || !message.guild) return;
    const c = message.content || "";
    // Fin du giveaway (« 🎉 Bravo … Vous gagnez … ») ou reroll (« 🔁 Nouveau tirage pour … »)
    if (!/^🎉 Bravo .* Vous gagnez/s.test(c) && !/^🔁 Nouveau tirage pour /.test(c)) return;
    if (!message.mentions.users.size || message.components.length) return;
    message.edit({ components: [row()] }).catch(() => {
      // Si Discord refuse de modifier le message (réponse à une commande…), on poste le bouton juste en dessous
      const ids = [...message.mentions.users.keys()].filter((id) => id !== client.user.id);
      message.channel
        .send({ content: `🔎 Check des gagnants : ${ids.map((id) => `<@${id}>`).join(", ")}`, components: [row()], allowedMentions: { parse: [] } })
        .catch(() => {});
    });
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton?.() || interaction.customId !== "gwcheck") return;
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: "❌ Seuls les administrateurs peuvent utiliser **Check**.", ephemeral: true }).catch(() => {});
    }
    // Réponse visible par tout le monde : chacun voit si les gagnants remplissent les conditions
    await interaction.deferReply().catch(() => {});
    // Gagnants : les membres mentionnés dans l'annonce (pas le bot)
    const ids = [...interaction.message.mentions.users.keys()].filter((id) => id !== client.user.id);
    const results = await check(interaction.guild, ids).catch(() => []);
    const embed = embedOf(results).setFooter({ text: `Vérifié par ${interaction.member?.displayName ?? interaction.user.username}` });
    interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  });

  return {
    definitions: [],
    handles: () => false,
    handle: async () => {},
    flush: () => timer && saveNow(),
    giveawayCheck: { check },
  };
};
