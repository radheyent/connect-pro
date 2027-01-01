import React from 'react';
import ErrorBoundary from '@/components/ErrorBoundary';
import CelebrationSystem, {
  RecentActivityPanel,
  fetchActivityItems,
  getActivityItems,
  startActivityRealtime,
  stopActivityRealtime,
  subscribeActivityItems,
} from '@/components/CelebrationSystem';
import { supabase } from '@/lib/supabase';
import PWAInstallButton from '@/components/PWAInstallButton';
import NotificationPrompt from '@/components/NotificationPrompt';
import { maybeNotifySalesReminders } from '@/lib/pushNotifications';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  LayoutDashboard, Users, Share2, PhoneMissed,
  BarChart3, Database, LogOut, Menu, Sun, Moon,
  Bell, Wallet, Car, Receipt, ExternalLink, Truck, BookOpenText, IndianRupee, ChevronDown, CalendarClock,
  CalendarCheck, FileText, FolderOpen, IdCard, Archive, Search, Phone
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { SalesTabs } from '@/components/sales/SalesUi';
import {
  applyTheme,
  getInitialTheme,
  hasSavedTheme,
  onSystemThemeChange,
  setTheme,
} from '@/lib/theme';

// ── Page title map ─────────────────────────────────────────────────────────
const PAGE_TITLES: Record<string, string> = {
  '/admin':                   'Dashboard',
  '/admin/employees':         'Employee Management',
  '/admin/leads':             'Lead Management',
  '/admin/followups':         'Follow-ups',
  '/admin/fake-calls':        'Fake Calls',
  '/admin/reports':           'Reports',
  '/admin/backup':            'Backup & Reset',
  '/admin/attendance':        'Attendance',
  '/admin/payroll':           'Payroll',
  '/admin/hr-backup':         'HR & Attendance Backup',
  '/admin/expenses/store':     'Store Expenses',
  '/admin/expenses/field':     'Field Expenses',
  '/admin/expenses/ledger':    'Ledger',
  '/admin/expenses/budget':    'Employee Spend Limit',
  '/admin/sales':             'Sales Dashboard',
  '/admin/sales/pending':     'Pending Sales',
  '/admin/sales/upload':      'Upload Sales',
  '/admin/sales/entry':       'Upload Sales',
  '/admin/sales/reports':     'Sales Reports',
  '/admin/sales/follow-ups':  'Follow-ups',
  '/employee':                'My Dashboard',
  '/employee/leads':          'My Leads',
  '/employee/expenses':       'My Expenses',
  '/employee/attendance':     'My Attendance',
  '/employee/salary':         'My Salary Slips',
  '/employee/documents':      'My Documents',
  '/employee/profile':        'My Profile',
  '/employee/sales':          'My Sales',
  '/field-boy':               'Field Closure Desk',
  '/field-boy/conveyance':    'My Conveyance',
  '/field-boy/sales':         'My Closed Sales',
  '/announcements':           'Announcements',
};

const getPageTitle = (pathname: string): string => {
  if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
  const sorted = Object.keys(PAGE_TITLES).sort((a, b) => b.length - a.length);
  for (const key of sorted) {
    if (pathname.startsWith(key + '/')) return PAGE_TITLES[key];
  }
  return 'Dashboard';
};

const DashboardLayout: React.FC = () => {
  const [showActivity, setShowActivity] = React.useState(false);
  const [isMobileOpen, setIsMobileOpen] = React.useState(false);
  // A-F13: single theme helper — saved choice wins, otherwise the OS
  // prefers-color-scheme decides (see src/lib/theme.ts).
  const [isDarkMode, setIsDarkMode] = React.useState(() => getInitialTheme());
  const { user, profile, signOut } = useAuth();
  const location  = useLocation();
  const navigate  = useNavigate();
  const activityRef = React.useRef<HTMLDivElement>(null);
  const remindedRef = React.useRef(false);

  // ── A-F12: honest "Live" pill ─────────────────────────────────────────────
  // Green "Live" only when the browser is online AND the Supabase realtime
  // socket is actually up. The socket is measured with a bare channel
  // (no DB bindings, no backend query): its SUBSCRIBED status proves the
  // realtime connection; anything else means it is down / reconnecting.
  const [isOnline, setIsOnline] = React.useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [realtimeUp, setRealtimeUp] = React.useState(false);

  React.useEffect(() => {
    const goOnline  = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  React.useEffect(() => {
    const ch = supabase.channel('layout-live')
      .subscribe((status) => setRealtimeUp(status === 'SUBSCRIBED'));
    return () => { supabase.removeChannel(ch); };
  }, []);

  const isLive = isOnline && realtimeUp;

  // ── A-F12: bell dot from a real unread count ──────────────────────────────
  // Unread source = the same Recent Activity list the bell dropdown shows
  // (shared via CelebrationSystem: same 30s cache, same realtime refresh).
  // An item is unread until the dropdown is opened; opening marks every
  // item currently shown as seen (ids persist in localStorage, capped at
  // 200, so a reload doesn't re-dot old items — only genuinely new ones
  // do). No backend / read_at column involved.
  const SEEN_ACTIVITY_KEY = 'cp-activity-seen';
  const [activityItems, setActivityItems] = React.useState(() => getActivityItems());
  const [seenActivityIds, setSeenActivityIds] = React.useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(SEEN_ACTIVITY_KEY);
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch { return new Set<string>(); }
  });

  React.useEffect(() => {
    if (!user || !profile) {
      stopActivityRealtime();
      setActivityItems([]);
      return;
    }
    startActivityRealtime(user, profile);
    const unsubscribe = subscribeActivityItems(setActivityItems);
    // Load once per login so the dot reflects real activity even before
    // the dropdown is ever opened; the panel reuses this same cache, so
    // opening the bell costs no extra query within 30s.
    fetchActivityItems(user, profile).then(setActivityItems);
    return () => { unsubscribe(); };
  }, [user?.id, profile?.id]); // eslint-disable-line

  const markActivitySeen = React.useCallback(() => {
    const unseen = activityItems.filter((i) => !seenActivityIds.has(i.id));
    if (!unseen.length) return;
    const next = new Set(seenActivityIds);
    unseen.forEach((i) => next.add(i.id));
    setSeenActivityIds(next);
    try {
      localStorage.setItem(SEEN_ACTIVITY_KEY, JSON.stringify([...next].slice(-200)));
    } catch { /* storage unavailable — seen state just won't survive reload */ }
  }, [activityItems, seenActivityIds]);

  // Clear on open — including items that arrive while the dropdown is open,
  // since the user is looking at the list.
  React.useEffect(() => {
    if (showActivity) markActivitySeen();
  }, [showActivity, activityItems, markActivitySeen]);

  const unreadCount = React.useMemo(
    () => activityItems.filter((i) => !seenActivityIds.has(i.id)).length,
    [activityItems, seenActivityIds]
  );

  // Once per login: one native reminder if the user has Pending follow-ups
  // due today (or overdue). Works without a push server. See NOTIFICATIONS.md.
  React.useEffect(() => {
    if (!user || !profile || remindedRef.current) return;
    remindedRef.current = true;
    const names = profile.name ? [profile.name, profile.name.split(' ')[0]] : undefined;
    maybeNotifySalesReminders({
      userId: user.id,
      isAdmin: profile.role === 'admin',
      closedByNames: profile.role === 'field_boy' ? names : undefined,
      followUpsUrl:
        profile.role === 'admin' ? '/admin/sales/follow-ups' :
        profile.role === 'field_boy' ? '/field-boy/sales' : '/employee/sales',
    });
  }, [user, profile]);

  const pageTitle = React.useMemo(() => getPageTitle(location.pathname), [location.pathname]);

  React.useEffect(() => {
    document.title = `${pageTitle} — Connect Pro`;
  }, [pageTitle]);

  const toggleDarkMode = () => {
    const next = !isDarkMode;
    setIsDarkMode(next);
    setTheme(next); // applies the 'dark' class + saves the explicit choice
  };

  // A-F13: one place keeps the 'dark' class in sync with state — mount,
  // toggle and OS change all flow through applyTheme in src/lib/theme.ts.
  // (Replaces the old second effect that re-applied only a saved '1'.)
  React.useEffect(() => {
    applyTheme(isDarkMode);
  }, [isDarkMode]);

  // A-F13: follow the OS theme while the user has no saved choice. Once
  // they toggle, their explicit choice wins (the helper also guards this).
  React.useEffect(() => {
    if (hasSavedTheme()) return;
    return onSystemThemeChange((dark) => setIsDarkMode(dark));
  }, []);

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (activityRef.current && !activityRef.current.contains(e.target as Node)) {
        setShowActivity(false);
      }
    };
    if (showActivity) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showActivity]);

  // ── Nav items per role ────────────────────────────────────────────────────
  const [expandedMenu, setExpandedMenu] = React.useState<string | null>(null);

  const navItems = React.useMemo(() => {
    const role = profile?.role || '';
    const dashPath =
      role === 'field_boy' ? '/field-boy' :
      role === 'employee'  ? '/employee'  :
      '/admin';

    const all = [
      // ── Admin ──
      { name: 'Dashboard',      path: dashPath,              icon: LayoutDashboard, roles: ['admin','employee','field_boy'] },
      { name: 'Employees',      path: '/admin/employees',    icon: Users,           roles: ['admin'] },
      { name: 'Attendance',     path: '/admin/attendance',   icon: CalendarCheck,   roles: ['admin'] },
      { name: 'Payroll',        path: '/admin/payroll',      icon: IndianRupee,     roles: ['admin'] },
      { name: 'HR Backup',      path: '/admin/hr-backup',    icon: Archive,         roles: ['admin'] },
      { name: 'All Leads',      path: '/admin/leads',        icon: Share2,          roles: ['admin'] },
      { name: 'Follow-ups',     path: '/admin/followups',    icon: CalendarClock,   roles: ['admin'] },
      { name: 'Fake Calls',     path: '/admin/fake-calls',   icon: PhoneMissed,     roles: ['admin'] },
      { name: 'Reports',        path: '/admin/reports',      icon: BarChart3,       roles: ['admin'] },
      // One Sales entry only — Add Sale, Upload Sales, Reports
      // and Follow-ups live inside the Sales page as tabs
      // (SalesTabs in SalesUi).
      { name: 'Sales',          path: '/admin/sales',        icon: BarChart3,       roles: ['admin'] },
      { name: 'Expenses', path: '/admin/expenses', icon: Wallet, roles: ['admin'], children: [
          { name: 'Store Expenses', path: '/admin/expenses/store', icon: Wallet },
          { name: 'Field Expenses', path: '/admin/expenses/field', icon: Truck },
          { name: 'Ledger',         path: '/admin/expenses/ledger', icon: BookOpenText },
          { name: 'Spend Limit',    path: '/admin/expenses/budget', icon: IndianRupee },
        ] },
      { name: 'Backup',         path: '/admin/backup',       icon: Database,        roles: ['admin'] },
      // ── Employee ──
      { name: 'My Leads',       path: '/employee/leads',     icon: Users,           roles: ['employee'] },
      { name: 'My Expenses',    path: '/employee/expenses',  icon: Receipt,         roles: ['employee'] },
      { name: 'My Attendance',  path: '/employee/attendance', icon: CalendarCheck,  roles: ['employee'] },
      { name: 'My Salary',      path: '/employee/salary',    icon: FileText,        roles: ['employee'] },
      { name: 'My Documents',   path: '/employee/documents', icon: FolderOpen,      roles: ['employee'] },
      { name: 'My Profile',     path: '/employee/profile',   icon: IdCard,          roles: ['employee'] },
      { name: 'My Sales',       path: '/employee/sales',     icon: BarChart3,       roles: ['employee'] },
      // ── Field Boy ──
      { name: 'My Conveyance',  path: '/field-boy/conveyance', icon: Car,           roles: ['field_boy'] },
      { name: 'My Closed Sales', path: '/field-boy/sales',    icon: BarChart3,       roles: ['field_boy'] },
      // ── Shared ──
      { name: 'Announcements',  path: '/announcements',      icon: Bell,            roles: ['admin','employee','field_boy'] },
    ];

    return all.filter(item => item.roles.includes(role));
  }, [profile?.role]);

  // ── A-F15: command palette (Ctrl+K) — jump to any page you can see ──
  // Entries are flattened from the role-filtered navItems above, so each
  // role only sees its own pages. Parent items with children (Expenses)
  // contribute their children, not the parent path (an expander, not a page).
  const [isPaletteOpen, setIsPaletteOpen] = React.useState(false);
  const [paletteQuery, setPaletteQuery] = React.useState('');

  const paletteEntries = React.useMemo(() => {
    const entries: { name: string; path: string; icon: any; group: string }[] = [];
    navItems.forEach((item: any) => {
      if (item.children) {
        item.children.forEach((c: any) => entries.push({ name: c.name, path: c.path, icon: c.icon, group: item.name }));
      } else {
        entries.push({ name: item.name, path: item.path, icon: item.icon, group: '' });
      }
    });
    return entries;
  }, [navItems]);

  const paletteResults = React.useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return paletteEntries;
    return paletteEntries.filter(e =>
      e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q) || e.group.toLowerCase().includes(q));
  }, [paletteQuery, paletteEntries]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteQuery('');
        setIsPaletteOpen(v => !v);
      } else if (e.key === 'Escape') {
        setIsPaletteOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ── Phone-only bottom navigation (liquid-glass pill, < lg only) ──────
  // Desktop sidebar/header stay as-is. Max 5 tabs per role: 4 primary
  // destinations + "More", which opens the same mobile Sheet as the
  // hamburger (all items incl. sign-out). No Search tab. Selected tab
  // expands into a labeled pill, the rest stay icon-only.
  const bottomTabs = React.useMemo(() => {
    switch (profile?.role) {
      case 'admin':
        return [
          { label: 'Home', path: '/admin', icon: LayoutDashboard, exact: true },
          { label: 'Leads', path: '/admin/leads', icon: Share2, exact: false },
          { label: 'Sales', path: '/admin/sales', icon: IndianRupee, exact: false },
          { label: 'Attendance', path: '/admin/attendance', icon: CalendarCheck, exact: false },
        ];
      case 'employee':
        // Ricky's order (2026-12-18): Calling first (jahan se call
        // kar sake), then Attendance, Sales, Home, More. No Profile
        // tab — profile/expenses/salary/documents/announcements/
        // sign-out stay inside the More Sheet.
        return [
          { label: 'Calling', path: '/employee/leads', icon: Phone, exact: false },
          { label: 'Attendance', path: '/employee/attendance', icon: CalendarCheck, exact: false },
          { label: 'Sales', path: '/employee/sales', icon: IndianRupee, exact: false },
          { label: 'Home', path: '/employee', icon: LayoutDashboard, exact: true },
        ];
      case 'field_boy':
        return [
          { label: 'Home', path: '/field-boy', icon: LayoutDashboard, exact: true },
          { label: 'Conveyance', path: '/field-boy/conveyance', icon: Car, exact: false },
          { label: 'Sales', path: '/field-boy/sales', icon: IndianRupee, exact: false },
          { label: 'Alerts', path: '/announcements', icon: Bell, exact: false },
        ];
      default:
        return [];
    }
  }, [profile?.role]);

  const isBottomTabActive = (tab: { path: string; exact: boolean }) =>
    tab.exact
      ? location.pathname === tab.path
      : location.pathname === tab.path || location.pathname.startsWith(tab.path + '/');
  // "More" is active whenever the current page is not a primary tab
  // (e.g. /announcements for admin/employee, expenses, payroll…).
  const isMoreActive = bottomTabs.length > 0 && !bottomTabs.some(isBottomTabActive);

  const handleSignOut = async () => { await signOut(); navigate('/login'); };

  // ── Sidebar content ───────────────────────────────────────────────────────
  const SidebarContent = React.useCallback(
    ({ onNavClick }: { onNavClick?: () => void } = {}) => (
      <div className="flex flex-col h-full bg-slate-900 text-white">
        {/* Logo */}
        <div className="px-4 py-4 flex items-center gap-3 border-b border-slate-800">
          <img src="/icon.svg" alt="Connect Pro" className="w-10 h-10 rounded-lg object-cover" />
          <span className="text-xl font-bold tracking-tight">Connect Pro</span>
        </div>

        {/* Nav links */}
        <nav className="sidebar-scroll flex-1 p-3 space-y-1 overflow-y-auto">
          <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-3 px-2">
            {profile?.role === 'admin' ? 'Admin Menu' : 'Main Menu'}
          </p>

          {navItems.map(item => {
            const Icon     = item.icon;
            const isDash   = item.name === 'Dashboard';
            const isExternal = item.path === 'external';
            const hasChildren = !!(item as any).children;
            const childActive = hasChildren && (item as any).children.some((c: any) =>
              location.pathname === c.path || location.pathname.startsWith(c.path + '/'));
            const isActive = !isExternal && !hasChildren && (isDash
              ? location.pathname === item.path
              : location.pathname === item.path ||
                location.pathname.startsWith(item.path + '/'));

            const linkClass = cn(
              'flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm',
              (isActive || childActive)
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/30'
                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
            );

            if (hasChildren) {
              const isOpen = expandedMenu === item.name || childActive;
              return (
                <div key={item.name}>
                  <button
                    type="button"
                    onClick={() => setExpandedMenu(isOpen ? null : item.name)}
                    className={cn(linkClass, 'w-full justify-between')}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className={cn(childActive && 'font-semibold')}>{item.name}</span>
                    </span>
                    <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', isOpen && 'rotate-180')} />
                  </button>
                  {isOpen && (
                    <div className="mt-1 ml-4 pl-3 border-l border-slate-800 space-y-1">
                      {(item as any).children.map((child: any) => {
                        const ChildIcon = child.icon;
                        const childIsActive = location.pathname === child.path || location.pathname.startsWith(child.path + '/');
                        return (
                          <Link
                            key={child.path}
                            to={child.path}
                            onClick={onNavClick}
                            className={cn(
                              'flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-all',
                              childIsActive
                                ? 'bg-blue-600/20 text-blue-400 font-semibold'
                                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                            )}
                          >
                            <ChildIcon className="h-3.5 w-3.5 shrink-0" />
                            <span>{child.name}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            return isExternal ? (
              <a
                key={item.name}
                href={(item as any).url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onNavClick}
                className={linkClass}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.name}</span>
              </a>
            ) : (
              <Link
                key={item.path}
                to={item.path}
                onClick={onNavClick}
                className={linkClass}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className={cn(isActive && 'font-semibold')}>{item.name}</span>
              </Link>
            );
          })}

          {/* Sign out */}
          <div className="pt-3 border-t border-slate-800 mt-3">
            <button
              onClick={handleSignOut}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-slate-400 hover:bg-slate-800 hover:text-white rounded-lg transition-all text-sm"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        </nav>

        {/* User info */}
        <div className="p-4 border-t border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-blue-600/20 border border-blue-500/30 flex items-center justify-center font-bold text-blue-400 text-sm">
            {profile?.name?.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{profile?.name}</p>
            <p className="text-xs text-slate-500 capitalize">
              {profile?.role?.replace('_', ' ')}
            </p>
          </div>
        </div>
      </div>
    ),
    [navItems, location.pathname, profile, handleSignOut]
  );

  return (
    <div className={cn(
      'flex h-screen overflow-hidden font-sans transition-colors duration-200 app-ambient dark-ambient',
      'bg-slate-50 text-slate-900',
      'dark:bg-slate-950 dark:text-slate-100'
    )}>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 bg-slate-900 dark:bg-slate-900/70 dark:backdrop-blur-xl shrink-0">
        <SidebarContent />
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">

        {/* Header */}
        <header className={cn(
          'h-14 sm:h-16 shrink-0 flex items-center justify-between px-3 sm:px-6 z-20 shadow-sm border-b transition-colors',
          'bg-white/75 backdrop-blur-xl border-white/60',
          'dark:bg-slate-900/75 dark:backdrop-blur-xl dark:border-slate-800'
        )}>
          {/* Left side */}
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            {/* Mobile hamburger */}
            <Sheet open={isMobileOpen} onOpenChange={setIsMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon"
                  className="lg:hidden h-8 w-8 dark:text-slate-300">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="p-0 w-64 bg-slate-900 dark:bg-slate-900/85 dark:backdrop-blur-xl border-none">
                <SidebarContent onNavClick={() => setIsMobileOpen(false)} />
              </SheetContent>
            </Sheet>

            {/* Dynamic page title */}
            <h1 className="text-sm sm:text-lg font-bold tracking-tight truncate dark:text-white">
              {pageTitle}
            </h1>
            {isLive ? (
              <span className="hidden sm:inline-flex px-2 py-0.5 bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400 text-[10px] font-bold rounded uppercase shrink-0">
                Live
              </span>
            ) : (
              <span
                className="hidden sm:inline-flex px-2 py-0.5 bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 text-[10px] font-bold rounded uppercase shrink-0"
                title="You're offline or the live connection is down"
              >
                Offline
              </span>
            )}
          </div>

          {/* Sales tabs — heading ke saath, beech wali khaali jagah
              mein (Ricky, 28 Dec 2026). Sirf Sales pages par. */}
          {location.pathname.startsWith('/admin/sales') && (
            <div className="mx-3 hidden min-w-0 flex-1 justify-center md:flex">
              <SalesTabs inHeader />
            </div>
          )}

          {/* Right side */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Command palette (Ctrl+K) */}
            <button
              onClick={() => { setPaletteQuery(''); setIsPaletteOpen(true); }}
              title="Search pages (Ctrl+K)"
              className={cn(
                'p-2 rounded-lg transition-colors',
                'text-slate-500 hover:bg-slate-100 hover:text-slate-700',
                'dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
              )}
            >
              <Search className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>

            {/* Dark mode */}
            <button
              onClick={toggleDarkMode}
              className={cn(
                'p-2 rounded-lg transition-colors',
                'text-slate-500 hover:bg-slate-100 hover:text-slate-700',
                'dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200'
              )}
            >
              {isDarkMode
                ? <Sun className="h-4 w-4 sm:h-5 sm:w-5" />
                : <Moon className="h-4 w-4 sm:h-5 sm:w-5" />}
            </button>

            {/* PWA install button */}
            <PWAInstallButton />

            {/* Activity bell */}
            <div className="relative" ref={activityRef}>
              <button
                onClick={() => setShowActivity(v => !v)}
                title={unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'Recent activity'}
                className={cn(
                  'p-2 rounded-lg border transition-colors relative',
                  'bg-white border-slate-200 text-slate-500 hover:bg-slate-50',
                  'dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-700',
                  showActivity && 'bg-slate-100 dark:bg-slate-700'
                )}
              >
                <Bell className="h-4 w-4 sm:h-5 sm:w-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-green-500 rounded-full border border-white dark:border-slate-900 animate-pulse" />
                )}
              </button>

              {/* Activity dropdown */}
              {showActivity && (
                <div
                  className={cn(
                    // A-F33: proper responsive width — no inline maxWidth patch.
                    'absolute top-11 right-0 w-[min(20rem,calc(100vw-1.5rem))] rounded-2xl shadow-2xl z-50 overflow-hidden border',
                    'bg-white/75 backdrop-blur-xl border-white/60',
                    'dark:bg-slate-900/85 dark:backdrop-blur-xl dark:border-slate-700'
                  )}
                >
                  <div className={cn(
                    'flex items-center justify-between px-4 py-3 border-b',
                    'bg-slate-50 border-slate-100',
                    'dark:bg-slate-800 dark:border-slate-700'
                  )}>
                    <span className="text-sm font-bold dark:text-white">Recent Activity</span>
                    <button
                      onClick={() => setShowActivity(false)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-lg leading-none"
                    >
                      &times;
                    </button>
                  </div>
                  <div className="p-3 dark:bg-slate-900">
                    <RecentActivityPanel onNavigate={() => setShowActivity(false)} />
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main className={cn(
          // Extra bottom padding on phone only, so page content is never
          // hidden behind the floating bottom navigation pill.
          // Background transparent: ambient light shell root se
          // dikhti hai, glass cards uske upar float karte hain.
          'flex-1 overflow-y-auto px-3 pt-3 pb-28 sm:px-4 sm:pt-4 lg:pb-4 transition-colors'
        )}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>

      {/* Command palette overlay */}
      {isPaletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4" onClick={() => setIsPaletteOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <div className="relative w-full max-w-md rounded-2xl shadow-2xl border bg-white border-slate-200 dark:bg-slate-900/85 dark:backdrop-blur-xl dark:border-slate-700 overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100 dark:border-slate-700">
              <Search className="h-4 w-4 text-slate-400 shrink-0" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={e => setPaletteQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && paletteResults[0]) { navigate(paletteResults[0].path); setIsPaletteOpen(false); } }}
                placeholder="Search pages… (Ctrl+K)"
                className="flex-1 bg-transparent outline-none text-sm dark:text-white placeholder:text-slate-400"
              />
              <button onClick={() => setIsPaletteOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-lg leading-none">&times;</button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {paletteResults.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-6">No pages match “{paletteQuery}”.</p>
              ) : paletteResults.map(entry => {
                const Icon = entry.icon;
                return (
                  <button key={entry.path} onClick={() => { navigate(entry.path); setIsPaletteOpen(false); }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-left hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-200">
                    <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="flex-1 truncate">{entry.name}</span>
                    {entry.group && <span className="text-[11px] text-slate-400">{entry.group}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Phone-only liquid-glass bottom navigation (< lg). Desktop
          keeps the sidebar exactly as before. */}
      {bottomTabs.length > 0 && (
        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-40 px-3 pointer-events-none lg:hidden"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}
        >
          <div className={cn(
            'pointer-events-auto mx-auto flex max-w-md items-center justify-between gap-1 rounded-full p-1.5',
            'border border-white/50 bg-white/70 shadow-2xl shadow-slate-900/20 backdrop-blur-xl backdrop-saturate-150',
            'dark:border-white/10 dark:bg-slate-900/70 dark:shadow-black/50'
          )}>
            {bottomTabs.map((tab) => {
              const Icon = tab.icon;
              const active = isBottomTabActive(tab);
              return (
                <Link
                  key={tab.path}
                  to={tab.path}
                  aria-label={tab.label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full transition-all duration-300',
                    active
                      ? 'bg-blue-600 px-4 text-white shadow-lg shadow-blue-600/30'
                      : 'w-11 px-0 text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/10'
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span
                    aria-hidden={!active}
                    className={cn(
                      'overflow-hidden whitespace-nowrap text-[13px] font-semibold transition-all duration-300',
                      active ? 'max-w-28 opacity-100' : 'max-w-0 opacity-0'
                    )}
                  >
                    {tab.label}
                  </span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setIsMobileOpen(true)}
              aria-label="More"
              aria-haspopup="dialog"
              aria-expanded={isMobileOpen}
              aria-current={isMoreActive ? 'page' : undefined}
              className={cn(
                'flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full transition-all duration-300',
                isMoreActive
                  ? 'bg-blue-600 px-4 text-white shadow-lg shadow-blue-600/30'
                  : 'w-11 px-0 text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/10'
              )}
            >
              <Menu className="h-5 w-5 shrink-0" />
              <span
                aria-hidden={!isMoreActive}
                className={cn(
                  'overflow-hidden whitespace-nowrap text-[13px] font-semibold transition-all duration-300',
                  isMoreActive ? 'max-w-28 opacity-100' : 'max-w-0 opacity-0'
                )}
              >
                More
              </span>
            </button>
          </div>
        </nav>
      )}

      <CelebrationSystem />
      <NotificationPrompt />
    </div>
  );
};

export default DashboardLayout;
