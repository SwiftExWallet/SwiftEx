// In-app notice for things that finish in the background of the app (RWA orders, Perps deposits /
// withdrawals): a Snackbar toast (same library and colours as Dashboard/reusables/Toasts) with a
// "View" action, plus a local notification (notifee) on its own Android channel.
// Never over the PIN screen: the tray notification is enough then.
import { Platform } from "react-native";
import notifee, { AndroidImportance } from "@notifee/react-native";
import Snackbar from "react-native-snackbar";
import { isAppLocked } from "./appLock";

export const TOAST_COLORS = { success: "#4CA6EA", error: "red" }; // as reusables/Toasts

const channels = new Map(); // id -> Promise
export const ensureChannel = ({ id, name }) => {
  if (Platform.OS !== "android") return Promise.resolve(null);
  if (!channels.has(id)) {
    channels.set(
      id,
      notifee.createChannel({ id, name, importance: AndroidImportance.DEFAULT }).catch(() => {
        channels.delete(id);
        return null;
      })
    );
  }
  return channels.get(id);
};

// notice: { channel: { id, name }, id, title, body, data, tone: 'success'|'error'|null,
//           toastOnly, onView }
export const showLocalNotice = async ({ channel, id, title, body, data, tone = null, toastOnly = false, onView }) => {
  if (!isAppLocked()) {
    try {
      Snackbar.show({
        text: `${title}. ${body}`,
        duration: Snackbar.LENGTH_LONG,
        numberOfLines: 3,
        ...(TOAST_COLORS[tone] ? { backgroundColor: TOAST_COLORS[tone] } : {}),
        ...(onView ? { action: { text: "View", textColor: "#FFFFFF", onPress: onView } } : {}),
      });
    } catch (e) {
      // ignore
    }
  }
  if (toastOnly) return;
  try {
    const channelId = await ensureChannel(channel);
    await notifee.displayNotification({
      id,
      title,
      body,
      data,
      android: { channelId: channelId || channel.id, pressAction: { id: "default" } },
      ios: { foregroundPresentationOptions: { alert: true, badge: false, sound: false } },
    });
  } catch (e) {
    // ignore: the toast / status card still shows it
  }
};
