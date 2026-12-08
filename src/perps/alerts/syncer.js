// Upload logic for liquidation alerts, with every side effect injected (unit tested with fakes).
// Never throws to callers: every failure is logged and reported as { sent: false, skipped }.
import { buildSnapshot, snapshotSignature, assetsNeedingPrice, contractReason } from "./snapshot";

export const THROTTLE_MS = 15 * 1000; // non-forced uploads: at most one per 15 s
export const RESEND_MS = 5 * 60 * 1000; // an unchanged snapshot is still re-sent after 5 min
export const BACKOFF_MS = 60 * 1000; // first wait after a 429 (doubles, max 10 min)
export const MAX_BACKOFF_MS = 10 * 60 * 1000;
// The server allows 6 snapshots per minute per device: stay one below it. A forced upload over the
// limit waits until the oldest one leaves the 60 s window.
export const RATE_WINDOW_MS = 60 * 1000;
export const RATE_MAX = 5;

// deps:
//   enabled()                     -> boolean (PERPS_ALERTS_ENABLED: off on testnet)
//   now()                         -> ms
//   getToken()                    -> FCM token | null
//   platform                      -> 'android' | 'ios' | 'web'
//   getAgent(user)                -> stored Perps agent | null (no agent = no Perps account set up)
//   loadRaw(agent, user)          -> { account, positionRisk, noDeposit } | null
//   loadMode(agent, user)         -> true | false | null
//   loadPrices(assets)            -> { ASSET: { price, discount } } | null
//   post(body) / del(body)        -> { status }   (throws on network errors)
//   saveWallet(wallet|null), loadWallet()  -> last wallet uploaded from this device
//   getPrefs(user)                -> { enabled, muted } (master switch + muted keys, per wallet)
//   saveMuted(user, keys)         -> keep only the muted keys of still-open positions
//   log({ step, status, msg })
//   schedule(fn, ms)              -> retry a forced upload later (after a 429 / while busy)
export const createAlertsSyncer = (deps) => {
  let lastSentAt = 0;
  let lastSig = null;
  let backoffUntil = 0;
  let backoffMs = BACKOFF_MS;
  let inflight = null;
  let pendingForce = null; // { reason, user, agent } waiting for the current upload / backoff
  let retryArmed = false;
  let sentTimes = []; // successful uploads in the last RATE_WINDOW_MS

  const safeLog = (e) => {
    try {
      deps.log(e);
    } catch (err) {
      // never let logging break a caller
    }
  };

  const armRetry = (ms) => {
    if (retryArmed || !deps.schedule) return;
    retryArmed = true;
    deps.schedule(() => {
      retryArmed = false;
      const p = pendingForce;
      pendingForce = null;
      if (p) sync({ ...p, force: true });
    }, Math.max(1000, ms));
  };

  const run = async ({ reason, force, user, agent, raw }) => {
    if (!deps.enabled() || !user) return { sent: false, skipped: "disabled" };
    const prefs = (await deps.getPrefs(user)) || { enabled: true, muted: [] };
    if (!prefs.enabled) return { sent: false, skipped: "off" }; // master switch off for this wallet
    const t0 = deps.now();
    if (t0 < backoffUntil) {
      if (force) {
        pendingForce = { reason, user, agent: agent || null };
        armRetry(backoffUntil - t0);
      }
      return { sent: false, skipped: "backoff" };
    }
    if (!force && t0 - lastSentAt < THROTTLE_MS) return { sent: false, skipped: "throttle" };
    sentTimes = sentTimes.filter((x) => t0 - x < RATE_WINDOW_MS);
    if (sentTimes.length >= RATE_MAX) {
      if (force) {
        pendingForce = { reason, user, agent: agent || null };
        armRetry(sentTimes[0] + RATE_WINDOW_MS - t0);
      }
      return { sent: false, skipped: "rate" };
    }

    const a = agent || (await deps.getAgent(user));
    if (!a) return { sent: false, skipped: "no-perps" };
    const data = raw || (await deps.loadRaw(a, user));
    if (!data || data.noDeposit || !data.account || !Array.isArray(data.positionRisk)) {
      return { sent: false, skipped: "no-data" };
    }
    const multiAssets = await deps.loadMode(a, user);
    const needPrice = multiAssets === true ? assetsNeedingPrice(data.account) : [];
    const prices = needPrice.length ? await deps.loadPrices(needPrice) : null;
    const snap = buildSnapshot({
      account: data.account,
      positionRisk: data.positionRisk,
      multiAssets,
      prices,
      muted: prefs.muted,
    });
    // A closed position's mute is forgotten (it starts unmuted when opened again).
    if (snap.info.keepMuted.length !== (prefs.muted || []).length) await deps.saveMuted(user, snap.info.keepMuted);
    const sig = snapshotSignature(user, snap.account);
    const t1 = deps.now();
    if (!force && sig === lastSig && t1 - lastSentAt < RESEND_MS) return { sent: false, skipped: "unchanged" };

    const token = await deps.getToken();
    if (!token) return { sent: false, skipped: "no-token" };
    const res = await deps.post({
      fcmToken: token,
      wallet: user,
      platform: deps.platform,
      snapshotAt: t1,
      reason: contractReason(reason),
      account: snap.account,
    });
    const status = res && res.status;
    if (status >= 200 && status < 300) {
      lastSentAt = deps.now();
      sentTimes.push(lastSentAt);
      lastSig = sig;
      backoffMs = BACKOFF_MS;
      await deps.saveWallet(user);
      if (snap.info.missingMaint.length || snap.info.skippedAssets.length || snap.info.droppedPositions) {
        safeLog({
          step: "alerts:partial",
          msg: `noMaint=${snap.info.missingMaint.join(",")} noPrice=${snap.info.skippedAssets.join(",")} dropped=${snap.info.droppedPositions}`,
        });
      }
      return {
        sent: true,
        reason: contractReason(reason),
        positions: snap.account.positions.length,
        token6: String(token).slice(-6),
      };
    }
    if (status === 429) {
      backoffUntil = deps.now() + backoffMs;
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
      if (force) {
        pendingForce = { reason, user, agent: a };
        armRetry(backoffUntil - deps.now());
      }
    }
    safeLog({ step: "alerts:snapshot", status, msg: (res && res.error) || `reason=${reason}` });
    return { sent: false, skipped: `http-${status}` };
  };

  const sync = (opts = {}) => {
    const o = { reason: "sync", force: false, ...opts };
    if (inflight) {
      if (o.force) {
        pendingForce = { reason: o.reason, user: o.user, agent: o.agent || null };
        inflight.then(() => {
          const p = pendingForce;
          pendingForce = null;
          if (p) sync({ ...p, force: true });
        });
      }
      return Promise.resolve({ sent: false, skipped: "busy" });
    }
    inflight = run(o)
      .catch((e) => {
        safeLog({ step: "alerts:snapshot:exception", msg: e && e.message });
        return { sent: false, skipped: "error" };
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  // Stop alerts for this device. Never throws.
  const remove = async (reason = "remove") => {
    try {
      // Let a running upload finish first, so it can't re-create the row after the DELETE.
      if (inflight) await inflight;
      const token = await deps.getToken();
      if (!token) return { removed: false, skipped: "no-token" };
      const res = await deps.del({ fcmToken: token });
      const ok = res && res.status >= 200 && res.status < 300;
      if (ok) {
        lastSig = null;
        lastSentAt = 0;
        await deps.saveWallet(null);
      } else safeLog({ step: "alerts:remove", status: res && res.status, msg: reason });
      return { removed: !!ok };
    } catch (e) {
      safeLog({ step: "alerts:remove:exception", msg: e && e.message });
      return { removed: false, skipped: "error" };
    }
  };

  // A wallet was deleted from the app: stop alerts if this device last uploaded for it.
  // Resolves once the stored wallet was read (fast); the DELETE itself runs on in the background
  // so the caller can go on (e.g. clear AsyncStorage) without waiting for the network.
  const onWalletRemoved = async (address) => {
    try {
      const last = await deps.loadWallet();
      if (!last || !address || String(last).toLowerCase() !== String(address).toLowerCase()) {
        return { removed: false, skipped: "other-wallet" };
      }
      return { removing: remove("wallet-removed") };
    } catch (e) {
      safeLog({ step: "alerts:wallet-removed:exception", msg: e && e.message });
      return { removed: false, skipped: "error" };
    }
  };

  return { sync, remove, onWalletRemoved };
};

// Bursts of forced uploads (e.g. order fill + position read-back + pull-to-refresh) collapse into
// one upload `ms` after the last request. The most specific reason of the burst is kept, and the
// newest caller data (`raw`) is used. Every caller gets the same result.
const REASON_RANK = ["close", "order", "margin", "deposit", "withdraw", "leverage", "push", "foreground", "background"];
const rankOf = (r) => {
  const i = REASON_RANK.indexOf(r);
  return i < 0 ? REASON_RANK.length : i;
};
export const createForceDebouncer = (send, { ms = 1500, schedule = setTimeout, cancel = clearTimeout } = {}) => {
  let timer = null;
  let next = null; // merged options
  let waiters = [];
  const flush = () => {
    timer = null;
    const opts = next;
    const ws = waiters;
    next = null;
    waiters = [];
    Promise.resolve()
      .then(() => send(opts))
      .catch(() => ({ sent: false, skipped: "error" }))
      .then((r) => ws.forEach((w) => w(r)));
  };
  return (opts) =>
    new Promise((resolve) => {
      if (!next || next.user !== opts.user) next = { ...opts };
      else {
        const reason = rankOf(opts.reason) < rankOf(next.reason) ? opts.reason : next.reason;
        next = { ...next, ...opts, reason, raw: opts.raw || next.raw, agent: opts.agent || next.agent };
      }
      waiters.push(resolve);
      if (timer) cancel(timer);
      timer = schedule(flush, ms);
    });
};

