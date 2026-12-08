import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  enablePushNotifications,
  ensurePushSubscription,
  isPushSupported,
  getNotificationPermissionState,
} from '@/lib/pushNotifications';
import { Bell } from 'lucide-react';
import { toast } from 'sonner';

// "Later" hides the banner for 7 days (was: every login until granted/denied).
const LATER_KEY = 'cp-notif-later';
const LATER_MS = 7 * 24 * 60 * 60 * 1000;

// Drop <NotificationPrompt /> once inside each dashboard layout (Admin/Employee/FieldBoy).
// Shows a small banner asking for permission; does nothing if already granted/denied/unsupported.
export default function NotificationPrompt() {
  const { user } = useAuth();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!user) return;
    if (!isPushSupported()) return;
    // Already allowed earlier (possibly before the VAPID key existed, so no
    // subscription was ever saved): silently make sure one exists now, so
    // server push starts working without the user doing anything.
    if (getNotificationPermissionState() === 'granted') {
      ensurePushSubscription(user.id);
      return;
    }
    if (getNotificationPermissionState() !== 'default') return;
    const laterAt = Number(localStorage.getItem(LATER_KEY) || 0);
    if (laterAt && Date.now() - laterAt < LATER_MS) return; // snoozed
    setShow(true);
  }, [user]);

  if (!show || !user) return null;

  const handleEnable = async () => {
    try {
      const result = await enablePushNotifications(user.id);
      setShow(false);
      if (!result.ok) {
        if (result.reason === 'denied') {
          toast.info('Notifications blocked — allow them from the browser site settings to turn them on.');
        } else {
          toast.error('Could not turn on notifications. Try again from browser settings.');
        }
        console.warn('Push notification setup:', result.reason);
      } else if (!('push' in result) || !result.push) {
        // Permission granted, but no VAPID key → local alerts only (see NOTIFICATIONS.md)
        toast.success('Notifications on — sale alerts and follow-up reminders will show on this device.');
      } else {
        toast.success('Notifications on.');
      }
    } catch (e) {
      console.warn('Push notification setup failed:', e);
      setShow(false);
      toast.error('Could not turn on notifications. Try again from browser settings.');
    }
  };

  const handleLater = () => {
    localStorage.setItem(LATER_KEY, String(Date.now()));
    setShow(false);
  };

  return (
    // A-F23: English text (the app UI is English-only) and, on small screens,
    // raised above the bottom nav (bottom-20) with side margins so it never
    // covers bottom content; desktop keeps the old bottom-right spot.
    <div className="fixed bottom-20 inset-x-4 sm:inset-x-auto sm:bottom-4 sm:right-4 z-50 flex items-center gap-3 rounded-xl border border-white/10 bg-slate-900/90 backdrop-blur-md px-4 py-3 shadow-lg sm:max-w-sm">
      <Bell className="h-5 w-5 text-blue-400 shrink-0" />
      <div className="flex-1 text-sm text-slate-200">
        Turn on notifications for new leads and updates
      </div>
      <button
        onClick={handleEnable}
        className="text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 rounded-lg"
      >
        Allow
      </button>
      <button
        onClick={handleLater}
        className="text-xs text-slate-400 hover:text-slate-200"
      >
        Later
      </button>
    </div>
  );
}
