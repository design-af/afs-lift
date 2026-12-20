// Thin wrappers over Capacitor plugins, with browser fallbacks so the app also runs in `vite dev`.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';

export const isNative = Capacitor.isNativePlatform();

export async function shareFile(name, text, mime = 'text/plain') {
  if (!isNative) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const res = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [res.uri], dialogTitle: `Save or send ${name}` });
}

export async function tap() {
  if (isNative) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

export async function buzz() {
  if (isNative) {
    try {
      await Haptics.vibrate({ duration: 500 });
      setTimeout(() => Haptics.vibrate({ duration: 500 }).catch(() => {}), 800);
    } catch {}
  } else if (navigator.vibrate) navigator.vibrate([500, 300, 500]);
}

const REST_ID = 4201;
let notifReady = null;

async function prepNotifications() {
  if (!isNative) return false;
  if (!notifReady) {
    notifReady = (async () => {
      try {
        let p = await LocalNotifications.checkPermissions();
        if (p.display !== 'granted') p = await LocalNotifications.requestPermissions();
        if (p.display !== 'granted') return false;
        await LocalNotifications.createChannel({ id: 'rest', name: 'Rest timer', description: 'Tells you when rest is over', importance: 5, vibration: true, visibility: 1 });
        return true;
      } catch {
        return false;
      }
    })();
  }
  return notifReady;
}

export async function scheduleRestEnd(at) {
  if (!(await prepNotifications())) return;
  await cancelRestEnd();
  await LocalNotifications.schedule({
    notifications: [{ id: REST_ID, title: 'Rest is over', body: 'Time for your next set.', channelId: 'rest', schedule: { at: new Date(at), allowWhileIdle: true } }],
  }).catch(() => {});
}

export async function cancelRestEnd() {
  if (!isNative) return;
  await LocalNotifications.cancel({ notifications: [{ id: REST_ID }] }).catch(() => {});
}
