import { supabase } from './supabase';
import { supabaseSales, deriveSaleStatus, todayLocal, isSalesConfigured } from './supabaseSales';

// Public VAPID key (safe to expose in frontend, this is not secret).
// NOTE: if VITE_VAPID_PUBLIC_KEY is not set (in Vercel env vars), server-sent
// push cannot work — enablePushNotifications still requests permission so
// LOCAL notifications (sale closed, follow-up reminders) keep working, and
// returns { ok: true, push: false }. See NOTIFICATIONS.md.
const VAPID_PUBLIC_KEY = (import.meta as any).env.VITE_VAPID_PUBLIC_KEY as string | undefined;

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map(c => c.charCodeAt(0)));
}

export function isPushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window;
}

// Shared subscribe + save step, used by both enablePushNotifications (first
// allow) and ensurePushSubscription (re-check after the VAPID key appears).
async function subscribeAndSave(userId: string) {
  const registration = await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY as string),
    });
  }

  const subJson = subscription.toJSON();

  // Save subscription against this user so backend can target them.
  // endpoint is UNIQUE in push_subscriptions, so re-saving the same
  // subscription is a harmless no-op update, not a duplicate row.
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: subJson.endpoint,
      p256dh: subJson.keys?.p256dh,
      auth: subJson.keys?.auth,
    },
    { onConflict: 'endpoint' }
  );

  if (error) {
    console.error('Failed to save push subscription:', error);
    return { ok: false, reason: 'save_failed' as const };
  }

  return { ok: true, push: true as const };
}

// Call this after login (e.g. from a "Enable Notifications" button or AuthContext).
// Returns { ok: true, push: true } when a real push subscription was saved,
// { ok: true, push: false } when only local (on-device) notifications were
// enabled because no VAPID key is configured — local alerts still work.
export async function enablePushNotifications(userId: string) {
  if (!isPushSupported()) {
    return { ok: false, reason: 'unsupported' as const };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, reason: 'denied' as const };
  }

  // No VAPID key configured → no server push possible, but local
  // notifications are now allowed, so this is still a success.
  if (!VAPID_PUBLIC_KEY) {
    return { ok: true, push: false as const };
  }

  return subscribeAndSave(userId);
}

// Silent re-check (A-F21): if the user granted permission BEFORE the VAPID
// key was set, no subscription was ever saved — and the Allow banner never
// shows again, because permission is already 'granted'. So on every login,
// if permission is already granted and a key is now configured, make sure a
// subscription exists. No prompt, no toast — best-effort only.
export async function ensurePushSubscription(userId: string) {
  try {
    if (!isPushSupported()) return;
    if (!VAPID_PUBLIC_KEY) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    await subscribeAndSave(userId);
  } catch (e) {
    // Never break login over a subscription re-check.
    console.warn('ensurePushSubscription failed:', e);
  }
}

export async function disablePushNotifications() {
  if (!isPushSupported()) return;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint);
    await subscription.unsubscribe();
  }
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

// Fires a real native OS/phone notification immediately (works while app is open,
// including foreground) via the service worker — used to convert in-app toasts
// into native notifications. Silently does nothing if permission isn't granted yet.
export async function showNativeNotification(
  title: string,
  body: string,
  opts?: { url?: string; tag?: string; icon?: string; type?: 'sale' | 'follow_up' | 'announcement' | 'general' }
) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, {
      body,
      icon: opts?.icon || '/icon.svg',
      badge: '/icon.svg',
      // `type` tells the click handler what this notification is about:
      // 'sale' → opens the leads page with ?celebrate=… (celebration replays),
      // anything else → opens its `url`.
      data: { url: opts?.url || '/', type: opts?.type || 'general' },
      tag: opts?.tag,
      renotify: !!opts?.tag,
      vibrate: [200, 100, 200],
    } as NotificationOptions);
  } catch (e) {
    console.warn('showNativeNotification failed:', e);
  }
}

// ── Daily sales reminders (works WITHOUT a push server) ────────────────────
// Called once per login from DashboardLayout. If the user has Pending sales
// with a follow-up date of today or earlier, fires ONE native notification
// for the day (guarded by a localStorage date flag, so it never spams).
// Employees/field boys see only their OWN follow-ups; admin sees the team's.
// Field boys are matched by Closed By name, employees by employee_id.
export async function maybeNotifySalesReminders(opts: {
  userId: string;
  isAdmin: boolean;
  closedByNames?: string[];
  followUpsUrl?: string;
}) {
  try {
    if (!isSalesConfigured) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const today = todayLocal();
    const flag = `cp-sales-reminder-${today}`;
    if (localStorage.getItem(flag)) return; // already reminded today
    localStorage.setItem(flag, '1');

    let query = supabaseSales
      .from('sales_records')
      .select('id,final_remarks,follow_up_date,employee_id,closed_by')
      .not('follow_up_date', 'is', null)
      .lte('follow_up_date', today)
      .limit(200);
    if (!opts.isAdmin) {
      if (opts.closedByNames?.length) {
        query = query.in('closed_by', opts.closedByNames);
      } else {
        query = query.eq('employee_id', opts.userId);
      }
    }
    const { data, error } = await query;
    if (error || !data) return;
    const due = data.filter((r: any) => deriveSaleStatus(r.final_remarks) === 'Pending');
    if (!due.length) return;
    const overdue = due.filter((r: any) => (r.follow_up_date || '') < today).length;
    const body = overdue > 0
      ? `${due.length} follow-up${due.length > 1 ? 's' : ''} due — ${overdue} overdue. Tap to open Follow-ups.`
      : `${due.length} follow-up${due.length > 1 ? 's' : ''} due today. Tap to open Follow-ups.`;
    await showNativeNotification('Connect Pro — Follow-ups due', body, {
      url: opts.followUpsUrl || (opts.isAdmin ? '/admin/sales/follow-ups' : '/employee/sales'),
      tag: `followups-${today}`,
      type: 'follow_up',
    });
  } catch (e) {
    console.warn('maybeNotifySalesReminders failed:', e);
  }
}
