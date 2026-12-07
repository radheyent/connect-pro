import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ErrorBoundary from './components/ErrorBoundary';
import DashboardLayout from './components/layout/DashboardLayout';
import { Toaster } from './components/ui/sonner';
import { TooltipProvider } from './components/ui/tooltip';

// ── Code-split route pages (A-F9) ───────────────────────────────────────────
// Each page loads on demand instead of all ~30 pages on first load.
// All pages use default exports, so React.lazy resolves them directly.
// Route paths, guards and behaviour are unchanged — pure performance change.
const LoginPage           = React.lazy(() => import('./pages/Auth/LoginPage'));
const AdminDashboard      = React.lazy(() => import('./pages/Admin/AdminDashboard'));
const EmployeeDashboard   = React.lazy(() => import('./pages/Employee/EmployeeDashboard'));
const FieldBoyDashboard   = React.lazy(() => import('./pages/FieldBoy/FieldBoyDashboard'));
const EmployeeManagement  = React.lazy(() => import('./pages/Admin/EmployeeManagement'));
const LeadManagement      = React.lazy(() => import('./pages/Admin/LeadManagement'));
const FollowUpsPage       = React.lazy(() => import('./pages/Admin/FollowUpsPage'));
const FakeCallsPanel      = React.lazy(() => import('./pages/Admin/FakeCallsPanel'));
const ReportsPage         = React.lazy(() => import('./pages/Admin/ReportsPage'));
const BackupPage          = React.lazy(() => import('./pages/Admin/BackupPage'));
const StoreExpensesPage   = React.lazy(() => import('./pages/Admin/StoreExpensesPage'));
const FieldExpensesPage   = React.lazy(() => import('./pages/Admin/FieldExpensesPage'));
const LedgerPage          = React.lazy(() => import('./pages/Admin/LedgerPage'));
const BudgetPage          = React.lazy(() => import('./pages/Admin/BudgetPage'));
const AdminAttendancePage = React.lazy(() => import('./pages/Admin/AdminAttendancePage'));
const AdminPayrollPage    = React.lazy(() => import('./pages/Admin/AdminPayrollPage'));
const HrBackupPage        = React.lazy(() => import('./pages/Admin/HrBackupPage'));
const EmployeeLeadsPage   = React.lazy(() => import('./pages/Employee/EmployeeLeadsPage'));
const EmployeeExpensesPage = React.lazy(() => import('./pages/Employee/EmployeeExpensesPage'));
const MyAttendancePage    = React.lazy(() => import('./pages/Employee/MyAttendancePage'));
const MySalaryPage        = React.lazy(() => import('./pages/Employee/MySalaryPage'));
const MyDocumentsPage     = React.lazy(() => import('./pages/Employee/MyDocumentsPage'));
const MyProfilePage       = React.lazy(() => import('./pages/Employee/MyProfilePage'));
const AnnouncementsPage   = React.lazy(() => import('./pages/AnnouncementsPage'));
const MyConveyancePage    = React.lazy(() => import('./pages/FieldBoy/MyConveyancePage'));
const SalesDashboardPage  = React.lazy(() => import('./pages/Admin/SalesDashboardPage'));
const SalesUploadPage     = React.lazy(() => import('./pages/Admin/SalesUploadPage'));
const SalesEntryPage      = React.lazy(() => import('./pages/Admin/SalesEntryPage'));
const SalesReportsPage    = React.lazy(() => import('./pages/Admin/SalesReportsPage'));
const SalesFollowUpsPage  = React.lazy(() => import('./pages/Admin/SalesFollowUpsPage'));
const EmployeeMySalesPage = React.lazy(() => import('./pages/Employee/MySalesPage'));
const FieldBoyMySalesPage = React.lazy(() => import('./pages/FieldBoy/MySalesPage'));

// ── Shared loading spinner (same look as the auth loading screens) ─────────
const RouteLoading = () => (
  <div className="min-h-screen flex items-center justify-center bg-slate-900">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      <p className="text-slate-400 text-sm">Loading...</p>
    </div>
  </div>
);

// Wrap a lazy page element in Suspense so the layout stays visible while
// the page chunk loads.
const withSuspense = (el: React.ReactNode) => (
  <Suspense fallback={<RouteLoading />}>{el}</Suspense>
);

// ── AccountNotSetUp (A-F6) ─────────────────────────────────────────────────
// Shown to a signed-in user whose account has no user_profiles row.
// Rendered by the route guard itself — NOT inside DashboardLayout — so the
// user never sees the layout's empty nav or a blank name, and "/" no longer
// bounces them to /login forever. One screen, used everywhere below.
const AccountNotSetUp = React.memo(() => {
  const { signOut } = useAuth();
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-800/80 p-8 text-center shadow-xl">
        <h1 className="text-xl font-semibold text-white">Account not set up</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          Your account isn&apos;t set up in Connect Pro yet, so there&apos;s nothing to show here.
          Please contact your admin to set up your profile.
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-6 inline-flex items-center justify-center rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          Sign out
        </button>
      </div>
    </div>
  );
});
AccountNotSetUp.displayName = 'AccountNotSetUp';

// ── ProtectedRoute ─────────────────────────────────────────────────────────
const ProtectedRoute = React.memo(({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) => {
  const { user, profile, loading, profileMissing } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-slate-400 text-sm">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  // A-F6: signed in but no user_profiles row — show the explicit screen
  // instead of letting the route render (empty nav) or bouncing to /login.
  // profileMissing is false on a transient fetch error, so that case keeps
  // the old behaviour and a user who DOES have a profile is unaffected.
  if (!profile && profileMissing) return <AccountNotSetUp />;

  if (allowedRoles && profile && !allowedRoles.includes(profile.role)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
});
ProtectedRoute.displayName = 'ProtectedRoute';

// ── RoleRedirect ───────────────────────────────────────────────────────────
const RoleRedirect = React.memo(() => {
  const { user, profile, loading, profileMissing } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-slate-400 text-sm">Redirecting...</p>
        </div>
      </div>
    );
  }

  // A-F6: same screen as ProtectedRoute (which normally catches this first)
  // — a signed-in user with no profile row is told so, not sent to /login.
  if (!profile) {
    if (user && profileMissing) return <AccountNotSetUp />;
    return <Navigate to="/login" replace />;
  }

  switch (profile.role) {
    case 'admin':     return <Navigate to="/admin"     replace />;
    case 'field_boy': return <Navigate to="/field-boy" replace />;
    case 'employee':  return <Navigate to="/employee"  replace />;
    default:          return <Navigate to="/login"     replace />;
  }
});
RoleRedirect.displayName = 'RoleRedirect';

// ── App ────────────────────────────────────────────────────────────────────
function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <TooltipProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={withSuspense(<LoginPage />)} />

              {/* ── Shared routes (all roles) ── */}
              {/* A-F10: single "/" layout route — RoleRedirect is its index
                  element (was a second, duplicate "/" route before). No
                  paths, guards or behaviour changed; "announcements" still
                  renders under "/" via the layout's <Outlet />. */}
              <Route
                path="/"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'employee', 'field_boy']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<RoleRedirect />} />
                <Route path="announcements" element={withSuspense(<AnnouncementsPage />)} />
              </Route>

              {/* ── Admin routes ── */}
              <Route
                path="/admin"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index              element={withSuspense(<AdminDashboard />)} />
                <Route path="employees"  element={withSuspense(<EmployeeManagement />)} />
                <Route path="leads"      element={withSuspense(<LeadManagement />)} />
                <Route path="followups"  element={withSuspense(<FollowUpsPage />)} />
                <Route path="fake-calls" element={withSuspense(<FakeCallsPanel />)} />
                <Route path="reports"    element={withSuspense(<ReportsPage />)} />
                <Route path="backup"     element={withSuspense(<BackupPage />)} />
                <Route path="attendance" element={withSuspense(<AdminAttendancePage />)} />
                <Route path="payroll"    element={withSuspense(<AdminPayrollPage />)} />
                <Route path="hr-backup"  element={withSuspense(<HrBackupPage />)} />
                <Route path="expenses/store" element={withSuspense(<StoreExpensesPage />)} />
                <Route path="expenses/field" element={withSuspense(<FieldExpensesPage />)} />
                <Route path="expenses/ledger" element={withSuspense(<LedgerPage />)} />
                <Route path="expenses/budget" element={withSuspense(<BudgetPage />)} />
                <Route path="expenses" element={withSuspense(<StoreExpensesPage />)} />
                <Route path="sales" element={withSuspense(<SalesDashboardPage />)} />
                <Route path="sales/upload" element={withSuspense(<SalesUploadPage />)} />
                <Route path="sales/entry" element={withSuspense(<SalesEntryPage />)} />
                <Route path="sales/reports" element={withSuspense(<SalesReportsPage />)} />
                <Route path="sales/follow-ups" element={withSuspense(<SalesFollowUpsPage />)} />
              </Route>

              {/* ── Employee routes ── */}
              <Route
                path="/employee"
                element={
                  <ProtectedRoute allowedRoles={['employee']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index            element={withSuspense(<EmployeeDashboard />)} />
                <Route path="leads"     element={withSuspense(<EmployeeLeadsPage />)} />
                <Route path="expenses"  element={withSuspense(<EmployeeExpensesPage />)} />
                <Route path="attendance" element={withSuspense(<MyAttendancePage />)} />
                <Route path="salary"     element={withSuspense(<MySalaryPage />)} />
                <Route path="documents"  element={withSuspense(<MyDocumentsPage />)} />
                <Route path="profile"    element={withSuspense(<MyProfilePage />)} />
                <Route path="sales"      element={withSuspense(<EmployeeMySalesPage />)} />
              </Route>

              {/* ── Field Boy routes ── */}
              <Route
                path="/field-boy"
                element={
                  <ProtectedRoute allowedRoles={['field_boy']}>
                    <DashboardLayout />
                  </ProtectedRoute>
                }
              >
                <Route index              element={withSuspense(<FieldBoyDashboard />)} />
                <Route path="conveyance"  element={withSuspense(<MyConveyancePage />)} />
                <Route path="sales"       element={withSuspense(<FieldBoyMySalesPage />)} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <Toaster position="top-right" richColors />
          </BrowserRouter>
        </TooltipProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;
