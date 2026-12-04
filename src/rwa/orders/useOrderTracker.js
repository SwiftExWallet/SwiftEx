import { useEffect, useRef, useState } from "react";
import { loadOrders, subscribeOrders } from "./orderStore";
import { orderWatcher } from "./orderService";

let nextToken = 1;

// This wallet's RWA orders for a screen (newest first) — re-renders on every change.
// It does NOT poll: the single app-wide watcher (orderWatcher, started by useRwaOrderBridge) does.
// While `active` (screen focused) it asks the watcher for an immediate check.
// viewing: what order cards the screen shows right now ({ all: true } | { orderId } | null) — a
// settled order shown there gets a toast only, no tray notification.
export const useOrderTracker = (wallet, active, viewing = null) => {
  const [orders, setOrders] = useState([]);
  const token = useRef(null);
  if (token.current === null) token.current = `screen-${nextToken++}`;

  useEffect(() => {
    if (!wallet) return undefined;
    let alive = true;
    loadOrders(wallet).then((l) => alive && setOrders(l));
    const unsub = subscribeOrders((w, list) => {
      if (alive && w === wallet) setOrders(list);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [wallet]);

  useEffect(() => {
    if (wallet && active) orderWatcher.tickNow();
  }, [wallet, active]);

  const vAll = !!(active && viewing && viewing.all);
  const vId = active && viewing && viewing.orderId ? viewing.orderId : null;
  useEffect(() => {
    const t = token.current;
    orderWatcher.setViewing(t, vAll ? { all: true } : vId ? { orderId: vId } : null);
    return () => orderWatcher.setViewing(t, null);
  }, [vAll, vId]);

  return { orders };
};
