/*
 * Branche le panneau web sur un index.js du bot (par exemple une nouvelle version).
 *
 *   node outils/ajouter-panel.js chemin/vers/index.js              → modifie le fichier
 *   node outils/ajouter-panel.js chemin/vers/index.js --sans-token → et vide le token
 *
 * Le script peut être relancé sans risque : il retire l'ancien branchement avant de mettre le nouveau.
 */
const fs = require("fs");

const file = process.argv[2];
if (!file) {
  console.error("Usage : node outils/ajouter-panel.js chemin/vers/index.js [--sans-token]");
  process.exit(1);
}
let code = fs.readFileSync(file, "utf8");
const original = code;

const MARK = "// ==== Panneau web ====";
const END_MARK = "// =======================";
const EXT_MARK = "// ==== Extensions ====";
const EXT_END = "// ==== fin extensions ====";
const RESTORE_MARK = "// ==== Panneau web : restauration ====";
const RESTORE_END = "// ==== fin restauration ====";
const LOGIN_OLD = "client.login(TOKEN).catch(";
const LOGIN_V1 = "(panel?.startOffline?.() ? new Promise(() => {}) : client.login(TOKEN)).catch(";
const LOGIN_NEW = "(panel?.startOffline?.() ? new Promise(() => {}) : loginBot()).catch(";
const PRESENCE_V1 = "    const forced = panel?.presence?.();\n    if (forced) return c.user.setPresence(forced);\n";
const PRESENCE = "    if (!c.isReady()) return;\n" + PRESENCE_V1;
// Quand le bot est mis hors ligne depuis le panneau, ces minuteries attendent son retour
const GUARDS = [
  [
    "setTimeout(() => Date.now() >= g.endsAt ? end(client2, messageId) : schedule(client2, messageId), Math.max(delay, 0))",
    "setTimeout(() => Date.now() >= g.endsAt ? (client2.isReady() ? end(client2, messageId) : setTimeout(() => schedule(client2, messageId), 6e4)) : schedule(client2, messageId), Math.max(delay, 0))",
    "giveaway → schedule",
  ],
  [
    "    function startVoiceXp(client2) {\n      setInterval(() => {\n",
    "    function startVoiceXp(client2) {\n      setInterval(() => {\n        if (!client2.isReady()) return;\n",
    "levels → startVoiceXp",
  ],
  // Messages privés (page « Messages privés » du panneau) : recevoir les MP des membres
  [
    "    GatewayIntentBits.GuildInvites\n    // suivi des invitations\n  ],",
    "    GatewayIntentBits.GuildInvites,\n    // suivi des invitations\n    GatewayIntentBits.DirectMessages\n    // messages privés (panneau web)\n  ],",
    "intents du client",
  ],
  // Rôle soutien (extensions/soutien.js) : voir le statut des membres (intent privilégié, facultatif)
  [
    "    GatewayIntentBits.DirectMessages\n    // messages privés (panneau web)\n  ],",
    "    GatewayIntentBits.DirectMessages,\n    // messages privés (panneau web)\n    GatewayIntentBits.GuildPresences\n    // privilégié, facultatif : rôle soutien selon le statut (/akira)\n  ],",
    "intents du client (statuts)",
  ],
  [
    "partials: [Partials.GuildMember, Partials.Message, Partials.Reaction, Partials.User]",
    "partials: [Partials.GuildMember, Partials.Message, Partials.Reaction, Partials.User, Partials.Channel]",
    "partials du client",
  ],
  // Avis des tickets (extensions/avis-tickets.js) : un salon de logs dédié…
  [
    '      roles: { label: "Rôles", emoji: "🎖️", channel: "logs-rôles", desc: "rank, derank, roleall" }\n',
    '      roles: { label: "Rôles", emoji: "🎖️", channel: "logs-rôles", desc: "rank, derank, roleall" },\n      avis: { label: "Avis tickets", emoji: "⭐", channel: "logs-avis-tickets", desc: "notes et commentaires laissés après la fermeture d\'un ticket" }\n',
    "logger → TYPES",
  ],
  // … et un signal quand un ticket est fermé, pour demander leur avis aux participants
  [
    '      await channel.send("Ce salon sera supprimé dans 5 secondes.").catch(() => {\n',
    '      guild.client.emit("ticketClosed", { guild, channel, ticket, messages, participants, closer, reason });\n      await channel.send("Ce salon sera supprimé dans 5 secondes.").catch(() => {\n',
    "tickets → closeTicket",
  ],
  // Sauvegarde dans Discord (extensions/sauvegarde-discord.js) : une dernière sauvegarde avant l'arrêt
  [
    '    weeklyboard.flush();\n    if (client.isReady()) {\n      console.log("🔴 Arrêt du bot…");',
    '    weeklyboard.flush();\n    try {\n      await globalThis.__avantArretBot?.();\n    } catch {\n    }\n    if (client.isReady()) {\n      console.log("🔴 Arrêt du bot…");',
    "arrêt du bot → sauvegarde",
  ],
  // Latence : le classement de la semaine recréait un formateur de date (lent) à chaque message
  [
    '    function parisDate(ts = Date.now()) {\n      const p = Object.fromEntries(\n        new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ts)).map((x) => [x.type, x.value])\n      );\n      return p;\n    }\n',
    '    var PARIS_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });\n    function parisDate(ts = Date.now()) {\n      const p = Object.fromEntries(\n        PARIS_FMT.formatToParts(new Date(ts)).map((x) => [x.type, x.value])\n      );\n      return p;\n    }\n',
    "classement de la semaine → date",
  ],
  // Bingo (extensions/bingo.js) : ouvrir un ticket pour le gagnant et l'organisateur
  [
    '    async function fetchMessages(channel) {\n      const all = [];',
    JSON.parse('"    // Ouvre un ticket sans formulaire (bingo\\u2026) : le membre + d\'autres personnes (ex. l\'organisateur)\\n    async function openTicketFor(guild, user, { reason, members = [], title, description } = {}) {\\n      const cfg = configOf(guild.id);\\n      const number = cfg.counter + 1;\\n      setConfig(guild.id, { counter: number });\\n      const category = cfg.categoryId && guild.channels.cache.get(cfg.categoryId);\\n      const staffRole = cfg.staffRoleId && guild.roles.cache.get(cfg.staffRoleId);\\n      const slug = user.username.toLowerCase().replace(/[^a-z0-9]/g, \\"\\").slice(0, 20) || \\"membre\\";\\n      const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks];\\n      const extra = [...new Set(members)].filter((id) => id && id !== user.id && id !== guild.members.me.id);\\n      const overwrites = [\\n        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },\\n        { id: user.id, allow },\\n        ...extra.map((id) => ({ id, allow })),\\n        { id: guild.members.me.id, allow: [...allow, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] }\\n      ];\\n      if (staffRole) overwrites.push({ id: staffRole.id, allow });\\n      const channel = await guild.channels.create({\\n        name: `ticket-${String(number).padStart(4, \\"0\\")}-${slug}`,\\n        type: ChannelType.GuildText,\\n        parent: category?.id,\\n        topic: `Ticket de ${user.tag} (${user.id})`,\\n        permissionOverwrites: overwrites,\\n        reason: `Ticket ouvert pour ${user.tag}`\\n      });\\n      tickets2[channel.id] = { guildId: guild.id, ownerId: user.id, number, reason: reason || \\"\\", claimedBy: null, openedAt: Date.now(), members: extra };\\n      save();\\n      const embed = new EmbedBuilder().setColor(8150271).setTitle(title || `\\ud83c\\udfab Ticket n\\u00b0${number}`).setDescription(description || reason || \\"Ticket ouvert.\\").setFooter({ text: \\"Le bouton \\u00ab Fermer \\u00bb ou /ticket fermer cl\\u00f4ture le ticket\\" }).setTimestamp();\\n      const pings = [user.id, ...extra];\\n      await channel.send({\\n        content: pings.map((id) => `<@${id}>`).join(\\" \\"),\\n        embeds: [embed],\\n        components: [buildTicketRow(false)],\\n        allowedMentions: { users: pings }\\n      });\\n      log2(guild, { category: \\"tickets\\", level: \\"ok\\", title: `Ticket n\\u00b0${number} ouvert`, description: `${user} \\u2192 ${channel}`, fields: reason ? [{ name: \\"Demande\\", value: reason.slice(0, 1024) }] : [], user });\\n      return channel;\\n    }\\n"') + '    async function fetchMessages(channel) {\n      const all = [];',
    "tickets → ouverture sans formulaire",
  ],
  [
    '    module2.exports = { definitions: [definition], handles, handle, isButton, handleComponent, onChannelDelete };',
    '    module2.exports = { definitions: [definition], handles, handle, isButton, handleComponent, onChannelDelete, openTicketFor };',
    "tickets → export",
  ],
  // /resetinvit et /addinvite (extensions/invitations.js) : invitations remises à zéro et bonus
  [
    '    function statsOf(guildId, inviterId) {\n      const list = Object.entries(joinsOf(guildId)).filter(([id, e]) => e.inviterId === inviterId && id !== inviterId);\n      const total = list.length;\n      const left = list.filter(([, e]) => e.left).length;\n      const fake = list.filter(([, e]) => !e.left && e.fake).length;\n      return { total, left, fake, valid: total - left - fake, list };\n    }\n',
    '    function statsOf(guildId, inviterId) {\n      const list = Object.entries(joinsOf(guildId)).filter(([id, e]) => e.inviterId === inviterId && id !== inviterId && !e.reset);\n      const total = list.length;\n      const left = list.filter(([, e]) => e.left).length;\n      const fake = list.filter(([, e]) => !e.left && e.fake).length;\n      const bonus = (data[guildId] ??= { joins: {} }).bonus?.[inviterId] ?? 0;\n      return { total, left, fake, bonus, valid: total - left - fake + bonus, list };\n    }\n    // Remet à zéro les invitations de ces membres (les arrivées restent dans l\'historique, mais ne comptent plus)\n    function resetInvites(guildId, inviterIds) {\n      const ids = new Set(inviterIds);\n      const g = (data[guildId] ??= { joins: {} });\n      let count = 0;\n      for (const e of Object.values(g.joins)) if (ids.has(e.inviterId) && !e.reset) {\n        e.reset = true;\n        count++;\n      }\n      for (const id of ids) if (g.bonus) delete g.bonus[id];\n      save();\n      return count;\n    }\n    // Ajoute (ou retire, si négatif) des invitations bonus\n    function addBonus(guildId, inviterIds, amount) {\n      const g = (data[guildId] ??= { joins: {} });\n      g.bonus ??= {};\n      for (const id of new Set(inviterIds)) {\n        g.bonus[id] = (g.bonus[id] ?? 0) + amount;\n        if (!g.bonus[id]) delete g.bonus[id];\n      }\n      save();\n    }\n    // Tous les membres qui ont des invitations (pour le classement)\n    function allInviters(guildId) {\n      const g = data[guildId] ?? { joins: {} };\n      const ids = new Set([...Object.values(g.joins).filter((e) => e.inviterId && !e.reset).map((e) => e.inviterId), ...Object.keys(g.bonus ?? {})]);\n      return [...ids].map((id) => ({ id, ...statsOf(guildId, id), list: void 0 }));\n    }\n',
    "invitations → reset et bonus",
  ],
  [
    '      onMemberLeave,\n      statsOf,\n      _flush: () => {',
    '      onMemberLeave,\n      statsOf,\n      resetInvites,\n      addBonus,\n      allInviters,\n      _flush: () => {',
    "invitations → export",
  ],
  [
    '          value: `**${stats.valid}** valides\n✅ ${stats.total} au total · 🚪 ${stats.left} partis · ⚠️ ${stats.fake} comptes récents`,',
    '          value: `**${stats.valid}** valides\n✅ ${stats.total} au total · 🚪 ${stats.left} partis · ⚠️ ${stats.fake} comptes récents${stats.bonus ? ` · 🎁 ${stats.bonus > 0 ? "+" : ""}${stats.bonus} bonus` : ""}`,',
    "invitations → bonus dans /invite",
  ],
  // .reroll (extensions/giveaway-reroll.js) : relancer un tirage sans la commande
  [
    '    function schedule(client2, messageId) {\n      const g = giveaways[messageId];',
    '    // Relance le tirage d\'un giveaway terminé (comme /giveaway reroll) ; renvoie les nouveaux gagnants\n    async function reroll(guild, messageId, count = 1, by = null) {\n      const g = giveaways[messageId];\n      if (!g || g.guildId !== guild.id) throw new Error("Giveaway introuvable.");\n      if (!g.ended) throw new Error("Ce giveaway n\'est pas encore terminé.");\n      const winners = await draw(guild, g, count, g.winners || []);\n      if (!winners.length) throw new Error("Plus aucun participant à tirer.");\n      g.winners = [...g.winners || [], ...winners];\n      save();\n      log2(guild, {\n        category: "giveaway",\n        title: "Giveaway : nouveau tirage",\n        description: `**${g.prize}**${by ? ` — par ${by}` : ""}\\nNouveau(x) gagnant(s) : ${winners.map((w) => `<@${w}>`).join(", ")}`\n      });\n      return { winners, prize: g.prize, channelId: g.channelId };\n    }\n    // Giveaways terminés d\'un salon, du plus récent au plus ancien\n    function endedIn(guildId, channelId) {\n      return Object.entries(giveaways).filter(([, g]) => g.ended && g.guildId === guildId && (!channelId || g.channelId === channelId)).sort(([, a], [, b]) => b.endsAt - a.endsAt).map(([id, g]) => ({ messageId: id, prize: g.prize, endsAt: g.endsAt, channelId: g.channelId }));\n    }\n    function schedule(client2, messageId) {\n      const g = giveaways[messageId];',
    "giveaways → reroll",
  ],
  [
    '    module2.exports = { definition, handleCommand, handleButton, restore, BUTTON_ID, parseDuration };',
    '    module2.exports = { definition, handleCommand, handleButton, restore, BUTTON_ID, parseDuration, reroll, endedIn };',
    "giveaways → export",
  ],
  // Bingo : pendant une partie, les nombres envoyés vite ne sont pas du spam
  [
    '      if (store.isTrusted(message.guild, message.author.id)) return;\n      const key = `${message.guild.id}:${message.author.id}`;\n      const now = Date.now();\n      const text = normalize(message.content',
    '      if (store.isTrusted(message.guild, message.author.id)) return;\n      if (globalThis.__bingoSalons?.has(message.channelId)) return;\n      const key = `${message.guild.id}:${message.author.id}`;\n      const now = Date.now();\n      const text = normalize(message.content',
    "anti-spam → salons de bingo",
  ],
  // Statut vocal : ne pas reprendre le bot pendant qu'il dit la bienvenue vocale ailleurs
  [
    "      if (guild.members.me.voice.channelId !== channel.id) joinVoice(guild, channel.id);\n      await rename(channel, nameFor(cfg, true), 15e3);",
    "      if (guild.members.me.voice.channelId !== channel.id && !globalThis.__vocalOccupe?.(guild.id)) joinVoice(guild, channel.id);\n      await rename(channel, nameFor(cfg, true), 15e3);",
    "statut vocal → pause pendant la bienvenue vocale",
  ],
  // /say : jusqu'à 3 images, message facultatif
  [
    "(o) => o.setName(\"message\").setDescription(\"Ce que le bot doit dire (\\\\n pour un retour à la ligne)\").setRequired(true).setMaxLength(2e3)\n      ).addChannelOption(\n        (o) => o.setName(\"salon\").setDescription(\"Salon (défaut : celui-ci)\").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice)\n      ),",
    "(o) => o.setName(\"message\").setDescription(\"Ce que le bot doit dire (\\\\n pour un retour à la ligne)\").setMaxLength(2e3)\n      ).addChannelOption(\n        (o) => o.setName(\"salon\").setDescription(\"Salon (défaut : celui-ci)\").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice)\n      ).addAttachmentOption((o) => o.setName(\"image\").setDescription(\"Image à envoyer avec le message\")).addAttachmentOption((o) => o.setName(\"image2\").setDescription(\"Deuxième image\")).addAttachmentOption((o) => o.setName(\"image3\").setDescription(\"Troisième image\")),",
    "/say → options image",
  ],
  // /say : jusqu'à 3 images, message facultatif
  [
    "      const content = interaction.options.getString(\"message\", true).replace(/\\\\n/g, \"\\n\");",
    "      const content = (interaction.options.getString(\"message\") ?? \"\").replace(/\\\\n/g, \"\\n\");\n      const sayImages = [\"image\", \"image2\", \"image3\"].map((n) => interaction.options.getAttachment?.(n)).filter(Boolean);\n      if (!content.trim() && !sayImages.length) return interaction.reply({ content: \"Écris un message ou ajoute une image.\", ephemeral: true });\n      const badImage = sayImages.find((a) => !/^image\\//.test(a.contentType || \"\") && !/\\.(png|jpe?g|gif|webp)$/i.test(a.name || \"\"));\n      if (badImage) return interaction.reply({ content: `« ${badImage.name} » n'est pas une image (png, jpg, gif ou webp).`, ephemeral: true });",
    "/say → images (lecture)",
  ],
  // /say : jusqu'à 3 images, message facultatif
  [
    "      const sent = await channel.send({ content, allowedMentions: canPing ? { parse: [\"users\", \"roles\", \"everyone\"] } : { parse: [\"users\"] } }).catch(() => null);\n      if (!sent) return interaction.reply({ content: `Je ne peux pas écrire dans ${channel}.`, ephemeral: true });\n      await interaction.reply({ content: `✅ Message envoyé dans ${channel}.`, ephemeral: true });",
    "      if (sayImages.length) await interaction.deferReply({ ephemeral: true });\n      const sayAnswer = (o) => interaction.deferred ? interaction.editReply(o) : interaction.reply(o);\n      const sent = await channel.send({ content: content || void 0, files: sayImages.map((a) => ({ attachment: a.attachment ?? a.url, name: a.name })), allowedMentions: canPing ? { parse: [\"users\", \"roles\", \"everyone\"] } : { parse: [\"users\"] } }).catch(() => null);\n      if (!sent) return sayAnswer({ content: `Je ne peux pas écrire dans ${channel}${sayImages.length ? \" (ou envoyer des fichiers : permission « Joindre des fichiers »)\" : \"\"}.`, ephemeral: true });\n      await sayAnswer({ content: `✅ Message envoyé dans ${channel}${sayImages.length ? ` avec ${sayImages.length} image${sayImages.length > 1 ? \"s\" : \"\"}` : \"\"}.`, ephemeral: true });",
    "/say → images (envoi)",
  ],
  // /say : jusqu'à 3 images, message facultatif
  [
    "\\`\\`\\`${content.slice(0, 1e3).replace(/`/g, \"'\")}\\`\\`\\``",
    "\\`\\`\\`${(content || \"(sans texte)\").slice(0, 1e3).replace(/`/g, \"'\")}\\`\\`\\`${sayImages.length ? `\\n🖼️ ${sayImages.length} image(s)` : \"\"}`",
    "/say → images (log)",
  ],
];

function replaceOnce(search, replacement, label) {
  const count = code.split(search).length - 1;
  if (count !== 1) {
    console.error(`❌ Impossible de trouver « ${label} » (${count} fois) : la structure du bot a changé.`);
    process.exit(1);
  }
  code = code.replace(search, replacement);
}
function removeBlock(start, end) {
  const i = code.indexOf(start);
  if (i === -1) return false;
  const j = code.indexOf(end, i);
  if (j === -1) return false;
  code = code.slice(0, i) + code.slice(j + end.length + 1); // +1 : le retour à la ligne
  return true;
}

if (process.argv.includes("--sans-token")) {
  code = code.replace(/const BOT_TOKEN = "[^"]*";[^\n]*/, 'const BOT_TOKEN = ""; // le token se met dans le fichier .env (DISCORD_TOKEN=...)');
  console.log("🔒 Token retiré du fichier.");
}

// 0) Retirer un éventuel ancien branchement
const hadOld = removeBlock(MARK, END_MARK) | removeBlock(RESTORE_MARK, RESTORE_END) | removeBlock(EXT_MARK, EXT_END);
code = code.split(PRESENCE).join("").split(PRESENCE_V1).join("");
for (const [before, after] of [...GUARDS].reverse()) code = code.split(after).join(before);
code = code.split(LOGIN_NEW).join(LOGIN_OLD).split(LOGIN_V1).join(LOGIN_OLD);
if (hadOld) console.log("🔁 Ancien branchement du panneau retiré.");

// 1) Appliquer une restauration en attente AVANT que les modules du bot lisent leurs fichiers
replaceOnce(
  "// src/index.js\n",
  `// src/index.js
${RESTORE_MARK}
(() => {
  const backupFile = require("path").join(require_paths().ROOT, "panel", "backup.js");
  if (!require("fs").existsSync(backupFile)) return;
  // Sauvegarde dans un salon Discord privé : récupérée ici si le disque a été effacé (Render)
  const fromDiscord = require("path").join(require_paths().ROOT, "panel", "restaurer-depuis-discord.js");
  if (process.env.SAUVEGARDE_DISCORD !== "0" && require("fs").existsSync(fromDiscord)) {
    try {
      require("child_process").execFileSync(process.execPath, [fromDiscord, require_paths().DATA_DIR], {
        stdio: "inherit",
        timeout: 9e4,
        env: { ...process.env, SAUVEGARDE_TOKEN: typeof BOT_TOKEN !== "undefined" ? BOT_TOKEN : "" }
      });
    } catch (err) {
      console.error("⚠️  Sauvegarde Discord : vérification impossible au démarrage :", err.message);
    }
  }
  try {
    require(backupFile).applyPendingRestore(require_paths().DATA_DIR);
  } catch (err) {
    console.error("❌ Restauration de la sauvegarde impossible :", err);
  }
})();
${RESTORE_END}
`,
  "// src/index.js"
);

// 2) Charger le panneau juste après la création du client Discord
replaceOnce(
  "\nasync function registerCommands(guild) {",
  `
${EXT_MARK}
// Fonctions ajoutées au bot, une par fichier dans le dossier extensions/ (ex. /classementvocal)
var extensions = [];
(() => {
  const fs = require("fs");
  const path = require("path");
  const dir = path.join(require_paths().ROOT, "extensions");
  if (!fs.existsSync(dir)) return;
  // Chaque extension écoute les messages : plus de 10 écouteurs est normal ici
  client.setMaxListeners(50);
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
    try {
      const ext = require(path.join(dir, name))({
        client,
        discord: require_src(),
        canvas: require_canvas(),
        weeklyboard,
        logger: require_logger(),
        store: require_store(),
        tickets: require_tickets(),
        invites: require_invites(),
        giveaways: require_giveaway(),
        dataDir: require_paths().DATA_DIR
      });
      extensions.push(ext);
      commands.definitions.push(...ext.definitions);
      const category = ui.CATEGORIES?.find((c) => c.id === ext.helpCategory);
      if (category) {
        const at = category.commands.indexOf(ext.helpAfter);
        category.commands.splice(at === -1 ? category.commands.length : at + 1, 0, ...ext.definitions.map((d) => d.name));
      }
    } catch (err) {
      console.error(\`❌ Extension \${name} impossible à charger :\`, err);
    }
  }
  if (!extensions.length) return;
  // Une extension peut modifier une commande du bot (ex. qui peut la voir)…
  for (const ext of extensions) ext.patchDefinitions?.(commands.definitions);
  const handle = commands.handle;
  commands.handle = async (interaction) => {
    // … ou bloquer une commande avant qu'elle s'exécute (ex. /giveaway réservé au rôle uhq)
    for (const ext of extensions) if (ext.guard && (await ext.guard(interaction)) === false) return;
    const ext = extensions.find((e) => e.handles(interaction.commandName));
    return ext ? ext.handle(interaction) : handle(interaction);
  };
})();
// Connexion : si « PRESENCE INTENT » n'est pas activé sur le portail Discord, le bot démarre quand même
// (sans le rôle soutien, qui a besoin de voir le statut des membres)
var loginBot = async () => {
  try {
    return await client.login(TOKEN);
  } catch (err) {
    const { GatewayIntentBits: I, Status } = require_src();
    if (!/disallowed intents/i.test(err?.message ?? "") || !client.options.intents.has(I.GuildPresences)) throw err;
    console.warn("⚠️  « PRESENCE INTENT » n'est pas activé sur le portail Discord : le bot démarre sans le rôle soutien.\\n   Pour l'activer : https://discord.com/developers/applications → ton application → Bot → Privileged Gateway Intents → PRESENCE INTENT, puis redémarre le bot.");
    client.options.intents = client.options.intents.remove(I.GuildPresences);
    client.ws._ws = null;
    client.ws.destroyed = false;
    client.ws.status = Status.Idle;
    return client.login(TOKEN);
  }
};
${EXT_END}
${MARK}
var panel = null;
(() => {
  const panelFile = require("path").join(require_paths().ROOT, "panel", "server.js");
  if (!require("fs").existsSync(panelFile)) return console.log("ℹ️  Panneau web absent (dossier panel/ introuvable).");
  try {
    panel = require(panelFile)({
      client,
      discord: require_src(),
      store: require_store(),
      logger: require_logger(),
      registerCommands: (g) => registerCommands(g),
      commands,
      ui,
      weeklyboard,
      extensions,
      // Écrit sur le disque les données gardées en mémoire (pour les sauvegardes)
      flush: () => {
        levels.flush();
        weeklyboard.flush();
        invites._flush();
        for (const ext of extensions) ext.flush?.();
      },
      // Mettre le bot en ligne / hors ligne depuis le panneau
      login: () => loginBot(),
      shutdown: async () => {
        activity.flush();
        levels.flush();
        invites._flush();
        weeklyboard.flush();
        for (const ext of extensions) ext.flush?.();
        if (client.isReady()) {
          await Promise.race([statusvoice.shutdown(client), new Promise((r) => setTimeout(r, 5e3))]);
          await new Promise((r) => setTimeout(r, 300));
          await client.destroy();
        }
      },
      // Après une remise en ligne : recompter le temps en vocal des membres déjà connectés
      resume: () => activity.start(client),
      dataDir: require_paths().DATA_DIR
    });
  } catch (err) {
    console.error("❌ Le panneau web n'a pas pu démarrer :", err);
  }
})();
${END_MARK}
async function registerCommands(guild) {`,
  "async function registerCommands"
);

// 3) Le statut choisi dans le panneau remplace le statut automatique
replaceOnce(
  "  const update = () => {\n    const members = c.guilds.cache.reduce(",
  "  const update = () => {\n" + PRESENCE + "    const members = c.guilds.cache.reduce(",
  "startPresence → update"
);

// 4) Mettre en pause les minuteries quand le bot est hors ligne
for (const [before, after, label] of GUARDS) replaceOnce(before, after, label);

// 5) Démarrer hors ligne si le bot a été mis hors ligne depuis le panneau
replaceOnce(LOGIN_OLD, LOGIN_NEW, "client.login(TOKEN)");

if (code === original) console.log("ℹ️  Rien à changer.");
else {
  fs.writeFileSync(file, code);
  console.log("✅ Panneau web branché.");
}
