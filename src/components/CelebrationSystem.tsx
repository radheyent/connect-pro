import React, { useEffect, useState, useRef, useCallback } from 'react';
import confetti from 'canvas-confetti';
import { supabase } from '@/lib/supabase';
import type { UserProfile } from '@/lib/supabase';
import type { User } from '@supabase/supabase-js';
import { supabaseSales, deriveSaleStatus } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { X, Star, Zap, Trophy } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useNavigate, useLocation } from 'react-router-dom';
import { showNativeNotification } from '@/lib/pushNotifications';
import { LoadingSkeleton, EmptyState } from '@/components/ui/loading-state';

// ── Types ────────────────────────────────────────────────────────────────────
export interface ActivityItem {
  id: string;
  type: 'sale' | 'announcement' | 'call';
  title: string;
  subtitle: string;
  time: string;
  // Where tapping this notification should go. Sale items point at the leads
  // page with ?celebrate=… so the pre-existing celebration overlay replays.
  url: string;
}
interface CelebrationData {
  uid: string;
  employeeName: string;
  leadName: string;
}

// ── Confetti burst helper ────────────────────────────────────────────────────
const fireCelebration = () => {
  const fire = (ratio: number, opts: confetti.Options) =>
    confetti({ origin: { y: 0.6 }, particleCount: Math.floor(200 * ratio), ...opts });
  fire(0.25, { spread: 26, startVelocity: 55, colors: ['#22c55e', '#3b82f6'] });
  fire(0.20, { spread: 60, colors: ['#f59e0b', '#ec4899'] });
  fire(0.35, { spread: 100, decay: 0.91, scalar: 0.8, colors: ['#a855f7', '#22d3ee'] });
  fire(0.10, { spread: 120, startVelocity: 25, decay: 0.92, scalar: 1.2 });
  fire(0.10, { spread: 120, startVelocity: 45, colors: ['#facc15', '#f97316'] });
};

// ── Celebration Overlay ──────────────────────────────────────────────────────
// Reduced-motion users get the same card with no confetti, no entrance
// animation and no 6s auto-close — it stays until they tap the close button.
// (There is no sound in the celebration, so there is nothing to mute.)
const CelebrationOverlay: React.FC<{ data: CelebrationData; onClose: () => void }> = ({ data, onClose }) => {
  const [reducedMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (reducedMotion) return; // static card, no confetti, no auto-close
    fireCelebration();
    const t = setTimeout(onClose, 6000);
    return () => clearTimeout(t);
  }, [onClose, reducedMotion]);

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/20 backdrop-blur-sm"
      style={reducedMotion ? undefined : { animation: 'fadeInOut 6s ease forwards' }}>
      <div className="bg-white rounded-3xl shadow-2xl border-2 border-yellow-300 p-8 max-w-sm w-full mx-4 text-center relative"
        style={reducedMotion ? undefined : { animation: 'bounceIn 0.6s cubic-bezier(0.36,0.07,0.19,0.97) both' }}>
        <button onClick={onClose} aria-label="Close celebration"
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 transition-colors">
          <X className="h-5 w-5" />
        </button>
        <div className="flex justify-center gap-1 mb-3">
          {[0,1,2,3,4].map(i => (
            <Star key={i} className="h-5 w-5 text-yellow-400 fill-yellow-400"
              style={reducedMotion ? undefined : { animation: `starPop 0.4s ${i * 0.08}s ease both` }} />
          ))}
        </div>
        <div className="text-6xl mb-3" style={reducedMotion ? undefined : { animation: 'pulse 1s infinite' }}>🏆</div>
        <h2 className="text-3xl font-black text-slate-900 tracking-tight mb-1">SALE CLOSED!</h2>
        <p className="text-blue-600 font-bold text-xl mb-1">{data.employeeName}</p>
        <p className="text-slate-500 text-sm mb-4">
          just closed&nbsp;<span className="font-semibold text-slate-800">"{data.leadName}"</span>
        </p>
        <div className="flex items-center justify-center gap-2 bg-gradient-to-r from-green-50 to-emerald-50 rounded-2xl py-3 px-4 border border-green-100">
          <Zap className="h-4 w-4 text-green-500 shrink-0" />
          <span className="text-green-700 text-sm font-semibold">Keep the momentum going! 🚀</span>
        </div>
        {!reducedMotion && (
          <div className="mt-4 h-1 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-blue-400 rounded-full" style={{ animation: 'shrink 6s linear forwards' }} />
          </div>
        )}
      </div>
      <style>{`
        @keyframes bounceIn {
          0%   { transform: scale(0.3) translateY(60px); opacity: 0; }
          50%  { transform: scale(1.08); opacity: 1; }
          70%  { transform: scale(0.96); }
          100% { transform: scale(1); }
        }
        @keyframes fadeInOut {
          0%   { opacity: 0; }
          8%   { opacity: 1; }
          82%  { opacity: 1; }
          100% { opacity: 0; }
        }
        @keyframes starPop {
          0%   { transform: scale(0) rotate(-40deg); opacity: 0; }
          100% { transform: scale(1) rotate(0); opacity: 1; }
        }
        @keyframes shrink {
          from { width: 100%; }
          to   { width: 0%; }
        }
      `}</style>
    </div>
  );
};

// ── Recent Activity Panel ─────────────────────────────────────────────────────
// Cached to avoid re-fetching on every bell open
let activityCache: ActivityItem[] = [];
let activityCacheTime = 0;
const CACHE_TTL = 30_000; // 30 seconds

// Tracks which lead IDs we've already fired a "Sale Closed" push for, so that
// unrelated edits to an already-Complete lead (notes, admin edits, etc.) don't
// keep re-triggering the notification and draining battery.
const notifiedSaleIds = new Set<string>();
const notifiedAnnouncementIds = new Set<string>();

// Tapping a sale notification opens the leads page and replays the celebration overlay.
const saleNotificationUrl = (role: string | undefined, leadId: string, empName: string, leadName: string) => {
  const base = role === 'admin' ? '/admin/leads' : role === 'field_boy' ? '/field-boy' : '/employee/leads';
  return `${base}?celebrate=${encodeURIComponent(leadId)}&emp=${encodeURIComponent(empName)}&lead=${encodeURIComponent(leadName)}`;
};

// Tapping a Sales Dashboard celebration opens the viewer's own Sales
// page and replays the celebration overlay (?celebrate=…), same as
// the leads version above — only the destination differs.
const saleRecordNotificationUrl = (role: string | undefined, saleId: string, empName: string, customerName: string) => {
  const base = role === 'admin' ? '/admin/sales' : role === 'field_boy' ? '/field-boy/sales' : '/employee/sales';
  return `${base}?celebrate=${encodeURIComponent(saleId)}&emp=${encodeURIComponent(empName)}&lead=${encodeURIComponent(customerName)}`;
};

// ── Shared activity list (A-F12) ─────────────────────────────────────────────
// The bell dot in DashboardLayout needs the same list RecentActivityPanel
// shows, even before the dropdown is ever opened — so the fetch, the 30s
// cache and the realtime invalidation live here at module level, and the
// layout subscribes to updates. No read/unread state is stored anywhere:
// an item counts as unread until the user opens the dropdown (the layout
// tracks seen ids in localStorage), then it is cleared on open.
type ActivityListener = (items: ActivityItem[]) => void;
const activityListeners = new Set<ActivityListener>();

export const subscribeActivityItems = (listener: ActivityListener): (() => void) => {
  activityListeners.add(listener);
  return () => { activityListeners.delete(listener); };
};

export const getActivityItems = (): ActivityItem[] => activityCache;

const notifyActivityListeners = (items: ActivityItem[]) => {
  activityListeners.forEach((l) => l(items));
};

// Same 3 queries the panel used to run itself (recent Complete sales,
// announcements, last call), capped at 5 items. Returns the 30s cache
// when fresh so the layout's login-time load and the bell-open load
// never double-fetch.
export const fetchActivityItems = async (user: User, profile: UserProfile): Promise<ActivityItem[]> => {
  const now = Date.now();
  if (activityCache.length > 0 && (now - activityCacheTime) < CACHE_TTL) {
    return activityCache;
  }

  try {
    const activityItems: ActivityItem[] = [];

    // Sales, announcements, and my last call — 3 parallel queries
    const [salesRes, annRes, callRes] = await Promise.all([
      supabase.from('leads').select('id,name,assigned_to,completed_date,last_call_date')
        .eq('status', 'Complete').order('last_call_date', { ascending: false }).limit(4),
      supabase.from('announcements').select('id,title,created_at')
        .order('created_at', { ascending: false }).limit(3),
      supabase.from('call_attempts').select('id,lead_id,created_at,duration_seconds')
        .eq('user_id', user.id).order('created_at', { ascending: false }).limit(1),
    ]);

    // Enrich sales with employee names (single batch query)
    if (salesRes.data?.length) {
      const ids = [...new Set(salesRes.data.map((s: any) => s.assigned_to).filter(Boolean))];
      const empMap: Record<string, string> = {};
      if (ids.length) {
        const { data: emps } = await supabase.from('user_profiles').select('id,name').in('id', ids);
        (emps || []).forEach((e: any) => { empMap[e.id] = e.name; });
      }
      salesRes.data.forEach((s: any) => {
        const empName = empMap[s.assigned_to] || 'Someone';
        const isMine  = s.assigned_to === user.id;
        activityItems.push({
          id: `s-${s.id}`, type: 'sale',
          title: isMine
            ? `🏆 You closed a sale! Well Done ${profile.name}!`
            : `🏆 ${empName} closed a sale!`,
          subtitle: `Customer: ${s.name}`,
          time: s.completed_date || s.last_call_date || '',
          // Tap → leads page + celebration overlay replays for this sale
          url: saleNotificationUrl(profile.role, s.id, empName, s.name),
        });
      });
    }

    (annRes.data || []).forEach((a: any) => {
      activityItems.push({
        id: `a-${a.id}`, type: 'announcement',
        title: `📢 Admin made an announcement`,
        subtitle: a.title, time: a.created_at,
        url: '/announcements',
      });
    });

    // Last call
    if (callRes.data?.length) {
      const c = callRes.data[0];
      const { data: lead } = await supabase.from('leads').select('name,phone').eq('id', c.lead_id).single();
      if (lead) {
        const leadsBase = profile.role === 'admin' ? '/admin/leads' : profile.role === 'field_boy' ? '/field-boy' : '/employee/leads';
        activityItems.push({
          id: `c-${c.id}`, type: 'call',
          title: `📞 You last called ${lead.name}`,
          subtitle: `${lead.phone} • ${c.duration_seconds || 0}s`,
          time: c.created_at,
          url: leadsBase,
        });
      }
    }

    const sorted = activityItems
      .filter(i => i.time)
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 5);

    activityCache     = sorted;
    activityCacheTime = Date.now();
    notifyActivityListeners(sorted);
    return sorted;
  } catch (e) {
    console.error('Activity panel error:', e);
    return activityCache;
  }
};

// Realtime channel for the activity list. Previously owned by the panel
// (created on open, removed on close), so nothing refreshed while the
// dropdown was closed. Now module-level: started by the layout on login
// and stopped on sign-out, so new sales/announcements refresh the list
// — and the bell dot — live. Same handlers as the panel had (including
// the native sale/announcement notifications and dedup sets).
let activityChannel: ReturnType<typeof supabase.channel> | null = null;
let activityChannelKey = '';

export const startActivityRealtime = (user: User, profile: UserProfile): void => {
  const key = `${user.id}:${profile.id}`;
  if (activityChannel && activityChannelKey === key) return;
  stopActivityRealtime();
  activityChannelKey = key;

  activityChannel = supabase.channel(`ra-panel-${user.id}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'leads', filter: 'status=eq.Complete' }, (p) => {
      if (p.new?.status === 'Complete' && p.old?.status !== 'Complete') {
        activityCacheTime = 0; void fetchActivityItems(user, profile);
        if (p.new?.assigned_to === user.id && !notifiedSaleIds.has(p.new.id)) {
          notifiedSaleIds.add(p.new.id);
          const destUrl = saleNotificationUrl(profile.role, p.new.id, profile.name, p.new?.name || 'a lead');
          showNativeNotification('🏆 Sale Closed!', `Well done ${profile.name}! You closed "${p.new?.name || 'a lead'}"`, { url: destUrl, tag: `sale-${p.new?.id}`, type: 'sale' });
        }
      }
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'announcements' }, (p) => {
      activityCacheTime = 0; void fetchActivityItems(user, profile);
      if (notifiedAnnouncementIds.has(p.new?.id)) return;
      notifiedAnnouncementIds.add(p.new?.id);
      const annTitle = p.new?.title || 'New Announcement';
      const annBody = p.new?.content || 'Tap to view the announcement';
      showNativeNotification(`📢 ${annTitle}`, annBody, { url: '/announcements', tag: `ann-${p.new?.id}`, type: 'announcement' });
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_attempts' }, () => { activityCacheTime = 0; void fetchActivityItems(user, profile); })
    .subscribe();
};

export const stopActivityRealtime = (): void => {
  if (activityChannel) supabase.removeChannel(activityChannel);
  activityChannel = null;
  activityChannelKey = '';
};

export const RecentActivityPanel: React.FC<{ onNavigate?: () => void }> = ({ onNavigate }) => {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [items, setItems]   = useState<ActivityItem[]>(activityCache);
  const [loading, setLoading] = useState(activityCache.length === 0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!user || !profile) { setLoading(false); return; }

    // Live channel is module-level now (owned by the layout, stopped on
    // sign-out) so the list — and the bell dot — refresh while closed.
    startActivityRealtime(user, profile);

    // Shared 30s cache with the layout's login-time load, so opening the
    // bell right after login costs no extra query.
    if (activityCache.length === 0 || (Date.now() - activityCacheTime) >= CACHE_TTL) {
      setLoading(true);
    }
    fetchActivityItems(user, profile).then((items) => {
      if (mountedRef.current) { setItems(items); setLoading(false); }
    });

    // No channel cleanup here: DashboardLayout owns the channel lifetime.
  }, [user?.id, profile?.id]); // eslint-disable-line

  if (loading) return (
    <LoadingSkeleton rows={3} barClassName="h-14 rounded-xl" className="p-1" />
  );

  if (!items.length) return (
    <EmptyState
      icon={<Trophy className="h-8 w-8 text-slate-300 mx-auto mb-2" />}
      title="No recent activity yet"
    />
  );

  return (
    <div className="space-y-2 max-h-80 overflow-y-auto">
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => { onNavigate?.(); navigate(item.url); }}
          title="Tap to open"
          className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border cursor-pointer hover:shadow-sm transition-shadow ${
          item.type === 'sale'         ? 'bg-gradient-to-r from-green-50 to-emerald-50 border-green-100'
          : item.type === 'announcement' ? 'bg-gradient-to-r from-blue-50 to-sky-50 border-blue-100'
          : 'bg-gradient-to-r from-slate-50 to-gray-50 border-slate-100'
        }`}>
          <div className="flex-1 min-w-0">
            <p className={`text-xs font-bold ${
              item.type === 'sale'         ? 'text-green-800'
              : item.type === 'announcement' ? 'text-blue-800'
              : 'text-slate-700'
            }`}>{item.title}</p>
            <p className="text-xs text-slate-500 truncate mt-0.5">{item.subtitle}</p>
          </div>
          <span className="text-[10px] text-slate-400 shrink-0 mt-0.5 whitespace-nowrap">
            {item.time ? formatDistanceToNow(new Date(item.time), { addSuffix: true }) : ''}
          </span>
        </button>
      ))}
    </div>
  );
};

// ── Global Celebration Listener ──────────────────────────────────────────────
// Only runs for non-admin users. Uses realtime only (no polling) to save battery.
const CelebrationSystem: React.FC = () => {
  const { profile } = useAuth();
  const [celebration, setCelebration] = useState<CelebrationData | null>(null);
  const seenIds = useRef<Set<string>>(new Set());

  const handleClose = useCallback(() => setCelebration(null), []);
  const navigate = useNavigate();
  const location = useLocation();

  // Notification tap (app was closed) → URL carries ?celebrate=… → show the overlay, then clean the URL
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const uid = params.get('celebrate');
    if (!uid) return;
    setCelebration({ uid, employeeName: params.get('emp') || 'Someone', leadName: params.get('lead') || 'a lead' });
    params.delete('celebrate'); params.delete('emp'); params.delete('lead');
    const qs = params.toString();
    navigate({ pathname: location.pathname, search: qs ? `?${qs}` : '' }, { replace: true });
  }, [location.search]); // eslint-disable-line

  // Notification tap (app already open) → service worker posts the target URL
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'NOTIFICATION_CLICK' && e.data.url) navigate(e.data.url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  useEffect(() => {
    // A-F26: admins receive celebrations too (teammates' sales) — only a
    // missing profile skips the listeners.
    if (!profile) return;

    const channel = supabase.channel(`celebrate-${profile.id}`)
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'leads', filter: 'status=eq.Complete' },
        async (payload) => {
          const newLead = payload.new as any;
          const oldLead = payload.old as any;
          if (newLead?.status !== 'Complete' || oldLead?.status === 'Complete') return;
          if (seenIds.current.has(newLead.id)) return;
          seenIds.current.add(newLead.id);

          let empName = 'Someone';
          if (newLead.assigned_to) {
            const { data } = await supabase
              .from('user_profiles').select('name').eq('id', newLead.assigned_to).single();
            if (data) empName = data.name;
          }
          setCelebration({ uid: newLead.id, employeeName: empName, leadName: newLead.name });
          if (newLead.assigned_to !== profile.id) {
            const destUrl = saleNotificationUrl(profile.role, newLead.id, empName, newLead.name);
            showNativeNotification('🏆 Team Update', `${empName} closed a sale: "${newLead.name}"`, { url: destUrl, tag: `team-sale-${newLead.id}`, type: 'sale' });
          }
        }
      ).subscribe();

    // ── A-F25: sales closed in the Sales Dashboard celebrate too ──
    // sales_records has no status column — status is derived from
    // Final Remarks only (deriveSaleStatus, the same rule the Sales
    // Dashboard uses). Same overlay + native notification as lead
    // completions above (admins included, see A-F26), and deduped by
    // sale id in the same seenIds set, so one sale never celebrates
    // twice in a session.
    // Two ways a sale celebrates (Ricky, 2026-12-18):
    //   UPDATE moving it to Confirm (Pending → Confirm), and
    //   INSERT of a SINGLE Confirm sale — source_file 'manual-entry'
    //   (Add Sale) or 'pending-gate' (Pending approve) only.
    // Bulk-upload INSERTs (source_file = the uploaded file name) are
    // explicitly ignored: no celebration, no notification to anyone.
    // A single Pending insert also stays silent until its UPDATE to
    // Confirm. NOTE: this needs sales_records in the sales project's
    // realtime publication — if it was never enabled there, these
    // listeners subscribe but never fire (check Supabase Dashboard →
    // Database → Replication if celebrations don't appear).
    const celebrateSaleRow = (newRow: any) => {
      const key = `sale:${newRow.id}`;
      if (seenIds.current.has(key)) return;
      seenIds.current.add(key);

      const empName = (newRow.employee_name || '').trim() || 'Someone';
      const customerName = (newRow.customer_name || '').trim() || 'a sale';
      setCelebration({ uid: newRow.id, employeeName: empName, leadName: customerName });
      if (newRow.employee_id !== profile.id) {
        const destUrl = saleRecordNotificationUrl(profile.role, newRow.id, empName, customerName);
        showNativeNotification('🏆 Team Update', `${empName} closed a sale: "${customerName}"`, { url: destUrl, tag: `team-sale-record-${newRow.id}`, type: 'sale' });
      }
    };

    const salesChannel = supabaseSales.channel(`celebrate-sales-${profile.id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sales_records' },
        (payload) => {
          const newRow = payload.new as any;
          if (!newRow?.id) return;
          // Bulk upload (or any non-single source) → silent, always.
          if (newRow.source_file !== 'manual-entry' && newRow.source_file !== 'pending-gate') return;
          if (deriveSaleStatus(newRow.final_remarks, newRow.remarks) !== 'Confirm') return;
          celebrateSaleRow(newRow);
        }
      )
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'sales_records' },
        (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;
          if (!newRow?.id) return;
          if (deriveSaleStatus(newRow.final_remarks, newRow.remarks) !== 'Confirm') return;
          // Already Confirm before this edit (when the old row is
          // available) → not a new closure, ignore.
          if (oldRow?.final_remarks !== undefined &&
              deriveSaleStatus(oldRow.final_remarks, oldRow.remarks) === 'Confirm') return;
          celebrateSaleRow(newRow);
        }
      ).subscribe();

    return () => { supabase.removeChannel(channel); supabaseSales.removeChannel(salesChannel); };
  }, [profile?.id]); // eslint-disable-line

  if (!celebration) return null;
  return <CelebrationOverlay data={celebration} onClose={handleClose} />;
};

export default CelebrationSystem;
