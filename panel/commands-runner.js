/*
 * Exécute les vraies commandes slash du bot depuis le panneau web.
 *
 * On fabrique une « fausse interaction » Discord qui se comporte comme une vraie :
 *  - les réponses privées (ephemeral) sont renvoyées au panneau ;
 *  - les réponses publiques sont postées dans le salon choisi, comme sur Discord.
 * La commande garde donc exactement le même comportement (vérifications, logs, sanctions…).
 */
const crypto = require("crypto");

// Types d'options des commandes slash (API Discord)
const T = { SUB: 1, GROUP: 2, STRING: 3, INTEGER: 4, BOOLEAN: 5, USER: 6, CHANNEL: 7, ROLE: 8, MENTIONABLE: 9, NUMBER: 10, ATTACHMENT: 11 };
const EPHEMERAL_FLAG = 64;
const MAX_WAIT_MS = 25000;

class CommandError extends Error {}

function fakeSnowflake() {
  // ID au format Discord (sert seulement d'identifiant interne)
  return (BigInt(Date.now() - 1420070400000) << 22n | BigInt(crypto.randomInt(0, 4194304))).toString();
}

/** Trouve la liste d'options « finale » (après sous-commande / groupe). */
function resolveDefinition(def, group, sub) {
  let options = def.options || [];
  if (options.some((o) => o.type === T.GROUP || o.type === T.SUB)) {
    if (group) {
      const g = options.find((o) => o.type === T.GROUP && o.name === group);
      if (!g) throw new CommandError("Groupe de sous-commandes inconnu");
      options = g.options || [];
    }
    const s = options.find((o) => o.type === T.SUB && o.name === sub);
    if (!s) throw new CommandError("Choisis une sous-commande");
    return s.options || [];
  }
  return options;
}

/** Vérifie et convertit les valeurs envoyées par le panneau, en résolvant membres/salons/rôles. */
async function resolveOptions(guild, client, optionDefs, raw) {
  const values = {};
  for (const o of optionDefs) {
    let v = raw?.[o.name];
    const empty = v === undefined || v === null || v === "";
    if (empty) {
      if (o.required) throw new CommandError(`L'option « ${o.name} » est obligatoire`);
      continue;
    }
    switch (o.type) {
      case T.STRING: {
        v = String(v);
        if (o.max_length && v.length > o.max_length) throw new CommandError(`« ${o.name} » : ${o.max_length} caractères maximum`);
        if (o.min_length && v.length < o.min_length) throw new CommandError(`« ${o.name} » : ${o.min_length} caractères minimum`);
        if (o.choices?.length && !o.choices.some((c) => c.value === v)) throw new CommandError(`« ${o.name} » : choix invalide`);
        values[o.name] = { type: o.type, value: v };
        break;
      }
      case T.INTEGER:
      case T.NUMBER: {
        const n = Number(v);
        if (!Number.isFinite(n) || (o.type === T.INTEGER && !Number.isInteger(n))) throw new CommandError(`« ${o.name} » : nombre invalide`);
        if (o.min_value !== undefined && n < o.min_value) throw new CommandError(`« ${o.name} » : minimum ${o.min_value}`);
        if (o.max_value !== undefined && n > o.max_value) throw new CommandError(`« ${o.name} » : maximum ${o.max_value}`);
        if (o.choices?.length && !o.choices.some((c) => c.value === n)) throw new CommandError(`« ${o.name} » : choix invalide`);
        values[o.name] = { type: o.type, value: n };
        break;
      }
      case T.BOOLEAN:
        values[o.name] = { type: o.type, value: v === true || v === "true" };
        break;
      case T.USER: {
        const id = String(v).trim();
        if (!/^\d{15,22}$/.test(id)) throw new CommandError(`« ${o.name} » : membre invalide`);
        const user = await client.users.fetch(id).catch(() => null);
        if (!user) throw new CommandError(`« ${o.name} » : utilisateur Discord introuvable`);
        const member = await guild.members.fetch(id).catch(() => null);
        values[o.name] = { type: o.type, value: id, user, member };
        break;
      }
      case T.CHANNEL: {
        const channel = guild.channels.cache.get(String(v));
        if (!channel) throw new CommandError(`« ${o.name} » : salon introuvable`);
        if (o.channel_types?.length && !o.channel_types.includes(channel.type)) throw new CommandError(`« ${o.name} » : ce type de salon n'est pas accepté`);
        values[o.name] = { type: o.type, value: channel.id, channel };
        break;
      }
      case T.ROLE: {
        const role = guild.roles.cache.get(String(v));
        if (!role) throw new CommandError(`« ${o.name} » : rôle introuvable`);
        values[o.name] = { type: o.type, value: role.id, role };
        break;
      }
      case T.MENTIONABLE: {
        const id = String(v);
        const role = guild.roles.cache.get(id);
        if (role) values[o.name] = { type: o.type, value: id, role };
        else {
          const user = await client.users.fetch(id).catch(() => null);
          if (!user) throw new CommandError(`« ${o.name} » : introuvable`);
          values[o.name] = { type: o.type, value: id, user, member: await guild.members.fetch(id).catch(() => null) };
        }
        break;
      }
      case T.ATTACHMENT: {
        // Fichier envoyé par le site : { name, data: "data:image/png;base64,…" }
        const m = typeof v?.data === "string" && v.data.match(/^data:([\w/+.-]+);base64,(.+)$/s);
        if (!m) throw new CommandError(`« ${o.name} » : fichier invalide`);
        const buf = Buffer.from(m[2], "base64");
        if (buf.length > 8 * 1024 * 1024) throw new CommandError(`« ${o.name} » : fichier trop gros (8 Mo maximum)`);
        const name = String(v.name || "fichier").replace(/[^\w.\- ]+/g, "_").slice(0, 80) || "fichier";
        values[o.name] = { type: o.type, value: name, attachment: { name, contentType: m[1], size: buf.length, attachment: buf, url: null } };
        break;
      }
      default:
        break;
    }
  }
  return values;
}

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const MAX_IMAGE = 6 * 1024 * 1024;

/** Images jointes à une réponse (cartes de rang, classements…), pour les afficher dans le panneau. */
function images(files) {
  const out = [];
  for (const f of files || []) {
    const data = Buffer.isBuffer(f) || f instanceof Uint8Array ? f : f?.attachment ?? f?.data?.attachment;
    const name = f?.name ?? f?.data?.name ?? "image.png";
    const type = IMAGE_TYPES[String(name).split(".").pop().toLowerCase()];
    if (!type || !data || !(Buffer.isBuffer(data) || data instanceof Uint8Array) || data.length > MAX_IMAGE) continue;
    out.push({ name, src: `data:${type};base64,${Buffer.from(data).toString("base64")}` });
  }
  return out;
}

/** Transforme une réponse de commande en données affichables dans le panneau. */
function serialize(payload) {
  if (typeof payload === "string") payload = { content: payload };
  payload = payload || {};
  const imgs = images(payload.files);
  const byName = Object.fromEntries(imgs.map((i) => [`attachment://${i.name}`, i.src]));
  const used = new Set();
  // Les embeds qui montrent une image jointe (attachment://…) reçoivent directement l'image
  const embeds = (payload.embeds || []).map((e) => {
    const json = typeof e?.toJSON === "function" ? e.toJSON() : { ...e };
    for (const key of ["image", "thumbnail"]) {
      const url = json[key]?.url;
      if (url && byName[url]) {
        json[key] = { ...json[key], url: byName[url] };
        used.add(url);
      }
    }
    return json;
  });
  return {
    content: payload.content || "",
    embeds,
    images: imgs.filter((i) => !used.has(`attachment://${i.name}`)),
    files: (payload.files || []).length - imgs.length,
    components: (payload.components || []).length,
  };
}

/** Retire les champs propres aux interactions avant de poster dans un salon. */
function toMessagePayload(payload) {
  if (typeof payload === "string") return { content: payload };
  const { ephemeral, fetchReply, withResponse, flags, ...rest } = payload || {};
  return rest;
}
const isEphemeral = (p) => !!(p && typeof p === "object" && (p.ephemeral || (Number(p.flags) & EPHEMERAL_FLAG)));

function createRunner({ client, commands, ui, PermissionFlagsBits }) {
  /** Liste des commandes, rangées par catégorie comme dans /help. */
  function list() {
    const byName = new Map(commands.definitions.map((d) => [d.name, d]));
    const used = new Set();
    const categories = (ui?.CATEGORIES || []).map((c) => {
      const cmds = c.commands.filter((n) => byName.has(n));
      cmds.forEach((n) => used.add(n));
      return { id: c.id, emoji: c.emoji, name: c.name, commands: cmds };
    });
    const others = [...byName.keys()].filter((n) => !used.has(n));
    if (others.length) categories.push({ id: "autres", emoji: "🧩", name: "Autres", commands: others });
    return { categories, definitions: commands.definitions };
  }

  /** Qui « tape » la commande : PANEL_DISCORD_ID s'il est sur le serveur, sinon le propriétaire. */
  async function executorOf(guild) {
    const preferred = process.env.PANEL_DISCORD_ID?.trim();
    if (preferred) {
      const m = await guild.members.fetch(preferred).catch(() => null);
      if (m) return m;
    }
    const owner = await guild.members.fetch(guild.ownerId).catch(() => null);
    if (!owner) throw new CommandError("Impossible de récupérer le propriétaire du serveur");
    return owner;
  }

  async function run({ guild, channel, name, group, sub, options }) {
    const found = commands.definitions.find((d) => d.name === name);
    if (!found) throw new CommandError("Commande inconnue");
    // Les commandes des extensions sont des SlashCommandBuilder : on lit leur forme JSON (types des sous-commandes)
    const def = typeof found.toJSON === "function" ? found.toJSON() : found;
    const optionDefs = resolveDefinition(def, group, sub);
    const values = await resolveOptions(guild, client, optionDefs, options);
    const member = await executorOf(guild);

    // Même règle que Discord : permissions par défaut de la commande
    if (def.default_member_permissions && member.id !== guild.ownerId) {
      const needed = BigInt(def.default_member_permissions);
      if (!member.permissions.has(needed)) throw new CommandError(`${member.user.tag} n'a pas la permission d'utiliser /${name}`);
    }

    const outputs = [];
    let publicMessage = null; // message posté pour la réponse publique (pour les editReply)
    let privateIndex = -1; // réponse privée à remplacer lors d'un editReply
    let deferredEphemeral = false;

    const pushPrivate = (payload) => {
      outputs.push({ kind: "private", ...serialize(payload) });
      privateIndex = outputs.length - 1;
    };
    const sendPublic = async (payload) => {
      const msg = await channel.send(toMessagePayload(payload));
      outputs.push({ kind: "public", channel: channel.name, url: msg.url, ...serialize(payload) });
      return msg;
    };

    const get = (n, required, types) => {
      const v = values[n];
      if (!v) {
        if (required) throw new CommandError(`Option « ${n} » manquante`);
        return null;
      }
      if (types && !types.includes(v.type)) return null;
      return v;
    };

    const interaction = {
      id: fakeSnowflake(),
      type: 2,
      applicationId: client.user.id,
      commandId: guild.commands.cache.find((c) => c.name === name)?.id ?? null,
      commandName: name,
      commandType: 1,
      customId: null,
      client,
      guild,
      guildId: guild.id,
      channel,
      channelId: channel.id,
      member,
      user: member.user,
      memberPermissions: member.permissions,
      appPermissions: guild.members.me?.permissionsIn(channel) ?? null,
      locale: "fr",
      guildLocale: guild.preferredLocale,
      createdTimestamp: Date.now(),
      createdAt: new Date(),
      replied: false,
      deferred: false,
      ephemeral: null,
      fromPanel: true,
      inGuild: () => true,
      inCachedGuild: () => true,
      inRawGuild: () => false,
      isRepliable: () => true,
      isCommand: () => true,
      isChatInputCommand: () => true,
      isContextMenuCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => false,
      isStringSelectMenu: () => false,
      isAnySelectMenu: () => false,
      isModalSubmit: () => false,
      isMessageComponent: () => false,
      options: {
        data: Object.entries(values).map(([n, v]) => ({ name: n, type: v.type, value: v.value })),
        getSubcommand: (required = true) => {
          if (!sub && required) throw new CommandError("Sous-commande manquante");
          return sub || null;
        },
        getSubcommandGroup: (required = false) => {
          if (!group && required) throw new CommandError("Groupe manquant");
          return group || null;
        },
        get: (n, required = false) => {
          const v = get(n, required);
          return v ? { name: n, type: v.type, value: v.value, user: v.user, member: v.member, channel: v.channel, role: v.role } : null;
        },
        getString: (n, r = false) => get(n, r, [T.STRING])?.value ?? null,
        getInteger: (n, r = false) => get(n, r, [T.INTEGER])?.value ?? null,
        getNumber: (n, r = false) => get(n, r, [T.NUMBER, T.INTEGER])?.value ?? null,
        getBoolean: (n, r = false) => get(n, r, [T.BOOLEAN])?.value ?? null,
        getUser: (n, r = false) => get(n, r, [T.USER, T.MENTIONABLE])?.user ?? null,
        getMember: (n) => get(n, false, [T.USER, T.MENTIONABLE])?.member ?? null,
        getChannel: (n, r = false) => get(n, r, [T.CHANNEL])?.channel ?? null,
        getRole: (n, r = false) => get(n, r, [T.ROLE, T.MENTIONABLE])?.role ?? null,
        getMentionable: (n, r = false) => {
          const v = get(n, r, [T.MENTIONABLE, T.USER, T.ROLE]);
          return v ? v.member || v.user || v.role : null;
        },
        getAttachment: (n, r = false) => get(n, r, [T.ATTACHMENT])?.attachment ?? null,
        getFocused: () => "",
      },
      async reply(payload) {
        if (this.replied || this.deferred) throw new CommandError("La commande a déjà répondu");
        this.replied = true;
        if (isEphemeral(payload)) {
          this.ephemeral = true;
          pushPrivate(payload);
          return { id: fakeSnowflake(), fetch: async () => null, interaction: this };
        }
        this.ephemeral = false;
        publicMessage = await sendPublic(payload);
        return payload?.fetchReply || payload?.withResponse ? publicMessage : { id: publicMessage.id, fetch: async () => publicMessage, interaction: this };
      },
      async deferReply(opts) {
        this.deferred = true;
        deferredEphemeral = isEphemeral(opts);
        this.ephemeral = deferredEphemeral;
        return { id: fakeSnowflake(), interaction: this };
      },
      async editReply(payload) {
        if (deferredEphemeral || this.ephemeral) {
          if (privateIndex >= 0) outputs[privateIndex] = { kind: "private", ...serialize(payload) };
          else pushPrivate(payload);
          return { id: fakeSnowflake() };
        }
        if (publicMessage) {
          const edited = await publicMessage.edit(toMessagePayload(payload));
          const i = outputs.findIndex((o) => o.url === publicMessage.url);
          if (i >= 0) outputs[i] = { ...outputs[i], ...serialize(payload) };
          return edited;
        }
        publicMessage = await sendPublic(payload);
        return publicMessage;
      },
      async followUp(payload) {
        if (isEphemeral(payload)) {
          outputs.push({ kind: "private", ...serialize(payload) });
          return { id: fakeSnowflake() };
        }
        return sendPublic(payload);
      },
      async update(payload) {
        return this.editReply(payload);
      },
      async fetchReply() {
        return publicMessage;
      },
      async deleteReply() {
        if (publicMessage) await publicMessage.delete().catch(() => {});
      },
      async showModal() {
        if (name === "reglementdefinir" || name === "hierarchiedefinir")
          throw new CommandError("Sur le site, le règlement et la hiérarchie se modifient dans l'onglet « 📜 Règlement & hiérarchie » de ce serveur");
        throw new CommandError("Cette commande ouvre un formulaire Discord : utilise-la directement sur Discord");
      },
      async respond() {},
    };

    // Même mise en forme des réponses que sur Discord (embeds colorés)
    ui?.wrap?.(interaction);

    const label = `/${name}${group ? ` ${group}` : ""}${sub ? ` ${sub}` : ""}`;
    console.log(`[Panneau] ${label} exécutée sur ${guild.name} (en tant que ${member.user.tag})`);

    let error = null;
    let finished = false;
    const task = Promise.resolve()
      .then(() => commands.handle(interaction))
      .then(() => (finished = true))
      .catch((err) => {
        finished = true;
        error = err instanceof CommandError ? err.message : err?.rawError?.message || err?.message || "Erreur inconnue";
        if (!(err instanceof CommandError)) console.error(`[Panneau] Erreur pendant ${label} :`, err);
      });
    await Promise.race([task, new Promise((r) => setTimeout(r, MAX_WAIT_MS))]);

    // Vrais pseudos pour les mentions <@id> affichées dans le panneau
    const ids = new Set();
    const scan = (t) => { for (const m of String(t || "").matchAll(/<@!?(\d{15,22})>/g)) ids.add(m[1]); };
    for (const o of outputs) {
      scan(o.content);
      for (const e of o.embeds) {
        scan(e.title); scan(e.description); scan(e.footer?.text);
        for (const f of e.fields || []) { scan(f.name); scan(f.value); }
      }
    }
    const mentions = {};
    await Promise.all([...ids].slice(0, 50).map(async (id) => {
      const m = guild.members.cache.get(id);
      const u = m?.user ?? client.users.cache.get(id) ?? (await client.users.fetch(id).catch(() => null));
      if (m || u) mentions[id] = m?.displayName ?? u.globalName ?? u.username;
    }));

    return {
      mentions,
      command: label,
      executor: { id: member.id, name: member.user.tag, avatar: member.user.displayAvatarURL({ size: 64 }) },
      outputs,
      error,
      pending: !finished,
    };
  }

  return { list, run, CommandError };
}

module.exports = { createRunner, CommandError, T, serialize };
