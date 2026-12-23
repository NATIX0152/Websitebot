/*
 * Routes des pages « Membres », « Modération », « Progression », « Giveaways & tickets »,
 * « Statistiques », « Historique » et « Sauvegarde ».
 *
 * On ne fait que LIRE les fichiers du bot ici. Toutes les modifications passent par les
 * vraies commandes du bot (via /api/guilds/:id/commands/run), pour garder ses vérifications.
 */
const { createBackup, stageRestore } = require("./backup.js");

// Mêmes formules que le bot (src/levels.js)
const xpForNext = (n) => 5 * n * n + 50 * n + 100;
function levelFromXp(xp) {
  let level = 0;
  let rest = xp;
  while (rest >= xpForNext(level)) {
    rest -= xpForNext(level);
    level++;
  }
  return { level, current: rest, needed: xpForNext(level) };
}
const DEFAULT_SANCTIONS = { 3: { action: "mute", duration: 36e5 }, 5: { action: "kick" }, 7: { action: "ban" } };

module.exports = function registerFeatures(ctx) {
  const { route, client, store, storage, getGuild, userInfo, bad, HttpError, dataDir, flushBot, snowflake, pushRestore } = ctx;
  const read = (name) => storage.readJson(name, {});

  // Résout plusieurs IDs d'utilisateurs en une fois (avec un plafond pour rester rapide)
  async function users(ids, max = 60) {
    const unique = [...new Set(ids.filter(Boolean))].slice(0, max);
    const list = await Promise.all(unique.map(userInfo));
    return Object.fromEntries(list.map((u) => [u.id, u]));
  }
  const roleInfo = (r) => ({ id: r.id, name: r.name, color: r.hexColor === "#000000" ? null : r.hexColor, position: r.position });

  /* ---------------- Membres ---------------- */
  route("GET", "/api/guilds/:id/members-recent", ({ params }) => {
    const g = getGuild(params.id);
    return [...g.members.cache.values()]
      .filter((m) => m.joinedTimestamp)
      .sort((a, b) => b.joinedTimestamp - a.joinedTimestamp)
      .slice(0, 24)
      .map((m) => ({ id: m.id, name: m.user.tag || m.user.username, display: m.displayName, avatar: m.displayAvatarURL({ size: 64 }), joinedAt: m.joinedTimestamp, bot: m.user.bot }));
  });

  route("GET", "/api/guilds/:id/members/:uid", async ({ params }) => {
    const g = getGuild(params.id);
    const uid = snowflake(params.uid, "Membre");
    const user = await client.users.fetch(uid).catch(() => null);
    if (!user) throw new HttpError(404, "Utilisateur Discord introuvable");
    const member = await g.members.fetch(uid).catch(() => null);
    const ban = member ? null : await g.bans.fetch(uid).catch(() => null);

    const warnsList = read("warns.json")[g.id]?.[uid] ?? [];
    const levels = read("levels.json")[g.id] ?? {};
    const xp = levels[uid]?.xp ?? 0;
    const lvl = levelFromXp(xp);
    const sorted = Object.entries(levels).filter(([, e]) => e.xp > 0).sort((a, b) => b[1].xp - a[1].xp);
    const rank = sorted.findIndex(([id]) => id === uid);
    const eco = read("economy.json")[g.id]?.[uid] ?? { wallet: 0, bank: 0 };
    const act = read("activity.json")[g.id]?.[uid] ?? { messages: 0, voiceMs: 0 };
    const cfg = store.get(g.id);
    const mods = await users(warnsList.map((w) => w.modId));
    const timeoutUntil = member?.communicationDisabledUntilTimestamp && member.communicationDisabledUntilTimestamp > Date.now() ? member.communicationDisabledUntilTimestamp : null;

    return {
      id: uid,
      name: user.tag || user.username,
      display: member?.displayName ?? user.globalName ?? user.username,
      avatar: (member ?? user).displayAvatarURL({ size: 256 }),
      bot: user.bot,
      createdAt: user.createdTimestamp,
      inGuild: !!member,
      banned: ban ? { reason: ban.reason || null } : null,
      isOwner: uid === g.ownerId,
      whitelisted: (cfg.whitelist || []).includes(uid),
      joinedAt: member?.joinedTimestamp ?? null,
      timeoutUntil,
      roles: member ? [...member.roles.cache.values()].filter((r) => r.id !== g.id).sort((a, b) => b.position - a.position).map(roleInfo) : [],
      can: member ? { kick: member.kickable, ban: member.bannable, mute: member.moderatable, roles: member.manageable } : { kick: false, ban: true, mute: false, roles: false },
      warns: warnsList.map((w, i) => ({ number: i + 1, reason: w.reason, at: w.at, mod: mods[w.modId]?.name ?? "?" })),
      level: { xp, level: lvl.level, current: lvl.current, needed: lvl.needed, rank: rank === -1 ? null : rank + 1 },
      economy: { wallet: eco.wallet || 0, bank: eco.bank || 0, ...(cfg.economy ? { name: cfg.economy.name, emoji: cfg.economy.emoji } : { name: "pièces", emoji: "🪙" }) },
      activity: { messages: act.messages || 0, voiceMs: act.voiceMs || 0 },
    };
  });

  /* ---------------- Modération ---------------- */
  route("GET", "/api/guilds/:id/moderation", async ({ params }) => {
    const g = getGuild(params.id);
    const bans = await g.bans.fetch().catch(() => null);
    const warns = read("warns.json")[g.id] ?? {};
    const warned = Object.entries(warns)
      .map(([id, list]) => ({ id, count: list.length, last: list.at(-1)?.at ?? 0, lastReason: list.at(-1)?.reason ?? "" }))
      .sort((a, b) => b.count - a.count || b.last - a.last)
      .slice(0, 50);
    const names = await users(warned.map((w) => w.id));
    const sanctions = store.get(g.id).warnSanctions ?? DEFAULT_SANCTIONS;
    return {
      bans: bans
        ? [...bans.values()].map((b) => ({ id: b.user.id, name: b.user.tag || b.user.username, avatar: b.user.displayAvatarURL({ size: 64 }), reason: b.reason || null }))
        : null,
      warned: warned.map((w) => ({ ...w, user: names[w.id] })),
      sanctions: Object.entries(sanctions)
        .map(([count, s]) => ({ count: Number(count), action: s.action, duration: s.duration ?? null }))
        .sort((a, b) => a.count - b.count),
      sanctionsAreDefault: !store.get(g.id).warnSanctions,
    };
  });

  /* ---------------- Niveaux & économie ---------------- */
  route("GET", "/api/guilds/:id/progression", async ({ params }) => {
    const g = getGuild(params.id);
    const cfg = store.get(g.id);
    const rewards = Object.entries(cfg.levels?.rewards || {})
      .map(([level, roleId]) => ({ level: Number(level), role: g.roles.cache.get(roleId) ? roleInfo(g.roles.cache.get(roleId)) : { id: roleId, name: "rôle supprimé" } }))
      .sort((a, b) => a.level - b.level);
    const shop = (cfg.economy?.shop || []).map((it, i) => ({
      article: i + 1,
      price: it.price,
      description: it.description || "",
      role: g.roles.cache.get(it.roleId) ? roleInfo(g.roles.cache.get(it.roleId)) : { id: it.roleId, name: "rôle supprimé" },
    }));
    const levels = Object.entries(read("levels.json")[g.id] ?? {}).filter(([, e]) => e.xp > 0).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10);
    const money = Object.entries(read("economy.json")[g.id] ?? {})
      .map(([id, a]) => [id, (a.wallet || 0) + (a.bank || 0)])
      .filter(([, t]) => t > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    const names = await users([...levels.map(([id]) => id), ...money.map(([id]) => id)]);
    return {
      rewards,
      shop,
      currency: { name: cfg.economy?.name ?? "pièces", emoji: cfg.economy?.emoji ?? "🪙" },
      topLevels: levels.map(([id, e]) => ({ user: names[id], xp: e.xp, level: levelFromXp(e.xp).level })),
      topMoney: money.map(([id, total]) => ({ user: names[id], total })),
    };
  });

  /* ---------------- Giveaways & tickets ---------------- */
  route("GET", "/api/guilds/:id/community", async ({ params }) => {
    const g = getGuild(params.id);
    const gws = Object.entries(read("giveaways.json"))
      .filter(([, x]) => x.guildId === g.id)
      .sort(([, a], [, b]) => Number(!!a.ended) - Number(!!b.ended) || (a.ended ? b.endsAt - a.endsAt : a.endsAt - b.endsAt))
      .slice(0, 30);
    const tickets = Object.entries(read("tickets.json")).filter(([chId, t]) => t.guildId === g.id && g.channels.cache.has(chId));
    const names = await users([...gws.flatMap(([, x]) => x.winners || []), ...tickets.flatMap(([, t]) => [t.ownerId, t.claimedBy])]);
    return {
      giveaways: gws.map(([messageId, x]) => ({
        messageId,
        prize: x.prize,
        endsAt: x.endsAt,
        ended: !!x.ended,
        winnersCount: x.winnersCount,
        entrants: (x.entrants || []).length,
        winners: (x.winners || []).map((id) => names[id]?.name ?? id),
        winnerIds: x.winners || [],
        channel: g.channels.cache.get(x.channelId)?.name ?? null,
        url: `https://discord.com/channels/${g.id}/${x.channelId}/${messageId}`,
      })),
      tickets: tickets
        .sort(([, a], [, b]) => b.openedAt - a.openedAt)
        .map(([channelId, t]) => ({
          channelId,
          channel: g.channels.cache.get(channelId)?.name,
          number: t.number,
          reason: t.reason || "",
          owner: names[t.ownerId]?.name ?? t.ownerId,
          claimedBy: t.claimedBy ? names[t.claimedBy]?.name ?? t.claimedBy : null,
          openedAt: t.openedAt,
          url: `https://discord.com/channels/${g.id}/${channelId}`,
        })),
    };
  });

  /* ---------------- Statistiques ---------------- */
  route("GET", "/api/guilds/:id/stats", ({ params, query }) => {
    const g = getGuild(params.id);
    const days = Math.min(90, Math.max(7, Number(query.get("days")) || 30));
    return { since: storage.stats.since(g.id), series: storage.stats.series(g.id, days), members: g.memberCount };
  });

  /* ---------------- Historique ---------------- */
  route("GET", "/api/history", ({ query }) => {
    const guildId = query.get("guild") || undefined;
    const limit = Math.min(500, Number(query.get("limit")) || 200);
    return storage.history.list({ guildId, limit });
  });

  /* ---------------- Sauvegarde ---------------- */
  route("GET", "/api/backup", () => {
    flushBot?.();
    storage.flushAll();
    return createBackup(dataDir);
  }, { download: () => `sauvegarde-bot-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json` });

  route(
    "POST",
    "/api/restore",
    ({ body }) => {
      let result;
      try {
        result = stageRestore(dataDir, body);
      } catch (err) {
        throw bad(err.message);
      }
      console.log(`[Panneau] Restauration demandée (${result.count} fichier(s)) : le bot redémarre…`);
      // Copie dans le salon de sauvegarde Discord : elle survit même si Render efface le disque
      const pushed = Promise.race([Promise.resolve(pushRestore?.(body)).catch((err) => console.error("⚠️  Copie de la restauration dans Discord impossible :", err.message)), new Promise((r) => setTimeout(r, 20000))]);
      // On quitte sans la sauvegarde automatique du bot (elle écraserait la restauration).
      // L'hébergeur relance le bot, qui applique la sauvegarde au démarrage.
      pushed.then(() => setTimeout(() => process.exit(1), 1500));
      return { ok: true, ...result };
    },
    { maxBody: 60 * 1024 * 1024, describe: ({ result }) => `Restauration d'une sauvegarde (${result.count} fichiers)` }
  );
};

module.exports.levelFromXp = levelFromXp;
