// Whether the in-app PIN lock (Dashboard/Modals/lockAppModal, shown by Home2 after the app was in
// the background) is up. Screens that open their own modals from outside events (e.g. a tapped
// Perps alert) wait until it is down, so nothing is shown on top of the PIN screen.
import { useEffect, useState } from "react";

let locked = false;
const listeners = new Set();

export const setAppLocked = (value) => {
  const next = !!value;
  if (next === locked) return;
  locked = next;
  listeners.forEach((fn) => fn(locked));
};

export const isAppLocked = () => locked;

export const onAppLockChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useAppLocked = () => {
  const [value, setValue] = useState(locked);
  useEffect(() => {
    setValue(locked);
    return onAppLockChange(setValue);
  }, []);
  return value;
};
