/*
 * Mesure de la latence du bot, toutes les minutes, gardée en mémoire (6 heures).
 *
 *  - gateway : ping de la connexion temps réel avec Discord (client.ws.ping)
 *  - api     : temps d'aller-retour d'une requête à l'API de Discord
 *  - arrivee : délai entre le clic sur une commande et le moment où le bot la reçoit
 *  - lag     : retard de la boucle du programme (processeur trop occupé)
 *  - cpu     : processeur utilisé, en % de ce que l'hébergeur autorise
 *
 * Un seul moniteur par client : le panneau et la commande /ping partagent le même.
 */
const fs = require("fs");
const { monitorEventLoopDelay } = require("perf_hooks");

const KEEP = 360; // 6 h à raison d'un point par minute
const RESOLUTION_MS = 20;
const monitors = new WeakMap();

/** Part de processeur et mémoire autorisées par le conteneur (Render gratuit : 0,1 processeur, 512 Mo). */
function containerLimits() {
  const out = { cpu: null, memoryMb: null };
  try {
    const [quota, period] = fs.readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim().split(/\s+/);
    if (quota !== "max") out.cpu = Number(quota) / Number(period);
  } catch {
    try {
      const quota = Number(fs.readFileSync("/sys/fs/cgroup/cpu/cpu.cfs_quota_us", "utf8"));
      const period = Number(fs.readFileSync("/sys/fs/cgroup/cpu/cpu.cfs_period_us", "utf8"));
      if (quota > 0) out.cpu = quota / period;
    } catch {}
  }
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const v = fs.readFileSync(file, "utf8").trim();
      const n = Number(v);
      if (v !== "max" && n > 0 && n < 2 ** 50) {
        out.memoryMb = Math.round(n / 1048576);
        break;
      }
    } catch {}
  }
  if (!out.cpu) out.cpu = require("os").availableParallelism?.() || require("os").cpus().length || 1;
  return out;
}

const median = (arr) => {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
};

function create(client) {
  const limits = containerLimits();
  const loop = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  loop.enable();
  const samples = [];
  let arrivals = [];
  let lastCpu = process.cpuUsage();
  let lastAt = process.hrtime.bigint();

  // Délai de réception des commandes (compté avant que le bot les traite)
  client.on("interactionCreate", (interaction) => {
    const d = Date.now() - interaction.createdTimestamp;
    if (d >= 0 && d < 60e3) arrivals.push(d);
  });

  /** Temps d'aller-retour d'une requête simple à l'API de Discord. */
  async function measureApi() {
    if (!client.isReady()) return null;
    const t = performance.now();
    try {
      await client.rest.get("/gateway");
      return Math.round(performance.now() - t);
    } catch {
      return null;
    }
  }

  function readLoad() {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage(lastCpu);
    const wallUs = Number(now - lastAt) / 1000;
    lastCpu = process.cpuUsage();
    lastAt = now;
    const used = (cpu.user + cpu.system) / wallUs; // en « cœurs »
    const lag = Math.max(0, Math.round(loop.percentile(99) / 1e6 - RESOLUTION_MS));
    const lagMax = Math.max(0, Math.round(loop.max / 1e6 - RESOLUTION_MS));
    loop.reset();
    return { cpu: Math.min(100, Math.round((used / limits.cpu) * 100)), lag, lagMax };
  }

  async function sample() {
    const api = await measureApi();
    const load = readLoad();
    const ws = client.isReady() && client.ws.ping >= 0 ? Math.round(client.ws.ping) : null;
    const s = {
      t: Date.now(),
      gateway: ws,
      api,
      arrivee: median(arrivals),
      lag: load.lag,
      lagMax: load.lagMax,
      cpu: load.cpu,
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    };
    arrivals = [];
    samples.push(s);
    if (samples.length > KEEP) samples.splice(0, samples.length - KEEP);
    return s;
  }
  setTimeout(() => sample().catch(() => {}), 15e3).unref?.();
  setInterval(() => sample().catch(() => {}), 60e3).unref?.();

  /** Moyennes (médianes) sur la dernière heure + conseils. */
  function summary(minutes = 60) {
    const since = Date.now() - minutes * 60e3;
    const recent = samples.filter((s) => s.t >= since);
    const m = (k) => median(recent.map((s) => s[k]));
    const sum = {
      gateway: m("gateway"),
      api: m("api"),
      arrivee: m("arrivee"),
      lag: m("lag"),
      cpu: m("cpu"),
      memoryMb: m("memoryMb"),
      points: recent.length,
    };
    return { ...sum, ...verdict(sum) };
  }

  function verdict(sum) {
    const tips = [];
    const onRender = process.env.RENDER === "true" || !!process.env.RENDER_SERVICE_ID;
    const far = (sum.api ?? 0) > 120 || (sum.gateway ?? 0) > 120;
    const busy = (sum.lag ?? 0) > 80 || (sum.cpu ?? 0) > 85;
    if (far) {
      tips.push({
        kind: "region",
        text: onRender
          ? "Le bot est loin des serveurs de Discord, qui sont aux États-Unis (côte Est). Sur Render, la région ne se change pas : crée un nouveau Web Service en région « Virginia (US East) » (ou « Ohio »), avec le même dépôt et les mêmes variables, puis supprime l'ancien. Les données reviennent toutes seules grâce à la sauvegarde Discord."
          : "Le bot est loin des serveurs de Discord, qui sont aux États-Unis (côte Est). Un hébergeur situé dans l'est des États-Unis répondra plus vite.",
      });
    }
    if (busy) {
      tips.push({
        kind: "cpu",
        text:
          limits.cpu < 0.5
            ? `Le processeur est saturé : l'hébergeur n'autorise que ${String(Math.round(limits.cpu * 100) / 100).replace(".", ",")} processeur. Sur Render, la formule « Starter » donne 0,5 processeur (5 fois plus) et supprime aussi la mise en veille.`
            : "Le processeur est très occupé : les commandes attendent leur tour.",
      });
    }
    if ((sum.arrivee ?? 0) > 1500 && !far && !busy) {
      tips.push({ kind: "arrivee", text: "Les commandes mettent du temps à arriver au bot. Si ça dure, redémarre le bot depuis le tableau de bord." });
    }
    const worst = Math.max(sum.api ?? 0, sum.gateway ?? 0, (sum.lag ?? 0) * 2);
    const level = sum.points === 0 ? "unknown" : busy || worst > 250 ? "bad" : far || worst > 120 ? "medium" : "good";
    return { level, tips };
  }

  return {
    limits,
    samples: () => samples.slice(),
    summary,
    sample,
    measureApi,
  };
}

/** Le moniteur du client (créé au premier appel). */
function get(client) {
  if (!monitors.has(client)) monitors.set(client, create(client));
  return monitors.get(client);
}

module.exports = { get, containerLimits };
