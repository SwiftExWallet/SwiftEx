// The ONE app-wide watcher for Perps deposits / withdrawals (pure factory; wired in fundsService.js).
//
// Runs the trackers' own checks (depositTracker.watchCredit / withdrawTracker.watchWithdraw — same
// intervals, backoff and safety rules, unchanged) whenever the app is in front and a deposit or
// withdrawal is unresolved, on ANY screen (before: only while the Perps tab was open).
// Nothing pending -> no checks and no network calls. Stops in the background; starts again (first
// check after ~1 s) when the app comes back to the front.
//
// Announces once when a deposit is credited / fails / becomes "status unknown", or a withdrawal
// arrives / fails. Only transitions seen by this code: a record loaded after a relaunch is the
// baseline (finished records are never kept by the trackers, and an "unknown" one carries
// `unknownNotifiedAt`), so nothing is announced twice or for older records.
export const createFundsWatcher = (deps) => {
  const now = deps.now || (() => Date.now());
  const { deposit, withdraw } = deps;

  let started = false;
  let unsubs = [];
  let user = null;
  let agent = null;
  let agentLoading = false;
  let active = false;
  let viewing = false;
  const stops = { deposit: null, withdraw: null };
  const seen = { deposit: null, withdraw: null };

  const sameUser = (r) => !!user && !!r && !!r.user && String(r.user).toLowerCase() === String(user).toLowerCase();
  const depPending = (r) => deposit.isActive(r) && !r.interrupted && deposit.mayBeCredited(r) && sameUser(r);
  const wdPending = (r) => withdraw.isActive(r) && sameUser(r);

  const setWatch = (kind, want) => {
    if (want && !stops[kind]) {
      stops[kind] = (kind === "deposit" ? deposit : withdraw).watch(agent, user);
    } else if (!want && stops[kind]) {
      try {
        stops[kind]();
      } catch (e) {
        // ignore
      }
      stops[kind] = null;
    }
  };

  const refresh = () => {
    const on = !!(deps.enabled() && started && active && user);
    const d = on && depPending(deposit.get());
    const w = on && wdPending(withdraw.get());
    if ((d || w) && !agent && !agentLoading) {
      // The trading key is read only when something is pending (local secure storage, no network).
      agentLoading = true;
      const forUser = user;
      Promise.resolve()
        .then(() => deps.getAgent(forUser))
        .catch(() => null)
        .then((a) => {
          agentLoading = false;
          if (forUser !== user) return;
          agent = a || null;
          if (agent) refresh();
        });
    }
    setWatch("deposit", !!(d && agent));
    setWatch("withdraw", !!(w && agent));
  };

  const flagsOf = (kind, r) =>
    kind === "deposit"
      ? { done: !!r.creditedAt, failed: !!r.failed, unknown: !!r.unknownStatus && !r.confirmedAt && !r.creditedAt && !r.failed }
      : { done: !!r.receivedAt, failed: !!r.failed, unknown: false };

  const onRecord = (kind, r) => {
    if (!r || !r.startedAt) {
      seen[kind] = null;
      refresh();
      return;
    }
    const f = flagsOf(kind, r);
    const s = seen[kind];
    if (!s || s.startedAt !== r.startedAt) {
      // First sight of this record (new deposit / relaunch): baseline, nothing to announce.
      seen[kind] = { startedAt: r.startedAt, ...f, unknown: f.unknown || !!r.unknownNotifiedAt };
      refresh();
      return;
    }
    let event = null;
    if (f.done && !s.done) event = kind === "deposit" ? "credited" : "arrived";
    else if (f.failed && !s.failed) event = "failed";
    else if (f.unknown && !s.unknown) event = "unknown";
    seen[kind] = { startedAt: r.startedAt, done: s.done || f.done, failed: s.failed || f.failed, unknown: s.unknown || f.unknown };
    if (event && !(event === "unknown" ? r.unknownNotifiedAt : r.notifiedAt)) announce(kind, event, r);
    refresh();
  };

  const announce = (kind, event, r) => {
    const tracker = kind === "deposit" ? deposit : withdraw;
    tracker.markNotified(r.startedAt, event === "unknown" ? { unknownNotifiedAt: now() } : { notifiedAt: now() });
    const finished = event === "credited" || event === "arrived";
    // On the Perps tab the screen says it itself ("Deposit credited" message / status card), and a
    // failure while the user is sending from the sheet is shown right there.
    if (viewing && (finished || (tracker.isSending && tracker.isSending()))) return;
    const { title, body } = deps.texts(kind, event, r);
    Promise.resolve()
      .then(() => deps.notify({ kind, event, record: r, title, body, toastOnly: viewing, sheet: !finished }))
      .catch(() => {});
  };

  return {
    start() {
      if (started) return;
      started = true;
      active = deps.appState.isActive();
      unsubs = [
        deposit.subscribe((r) => onRecord("deposit", r)),
        withdraw.subscribe((r) => onRecord("withdraw", r)),
        deps.appState.subscribe((a) => {
          active = !!a;
          refresh();
        }),
      ];
      // Saved records after a relaunch (baseline, then normal tracking).
      Promise.resolve(deposit.load && deposit.load()).catch(() => {}).then(() => onRecord("deposit", deposit.get()));
      Promise.resolve(withdraw.load && withdraw.load()).catch(() => {}).then(() => onRecord("withdraw", withdraw.get()));
    },
    stop() {
      unsubs.forEach((u) => u && u());
      unsubs = [];
      setWatch("deposit", false);
      setWatch("withdraw", false);
      started = false;
    },
    setUser(u) {
      const next = u || null;
      if (next === user) return;
      user = next;
      agent = null;
      setWatch("deposit", false);
      setWatch("withdraw", false);
      refresh();
    },
    // The Perps screen got (or changed) its trading key: use it.
    setAgent(a, forUser) {
      if (!a || !forUser || forUser !== user) return;
      if (agent !== a) {
        agent = a;
        setWatch("deposit", false);
        setWatch("withdraw", false);
      }
      refresh();
    },
    // The Perps tab is on screen (its status card / messages show the result).
    setViewing(v) {
      viewing = !!v;
    },
    isWatching: (kind) => !!stops[kind],
  };
};
