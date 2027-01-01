import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { FAKE_CALL_THRESHOLD_SECONDS } from '@/lib/callRules';
import { 
  Card, 
  CardContent, 
  CardHeader, 
  CardTitle,
  CardDescription
} from '@/components/ui/card';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip as RechartsTooltip, 
  ResponsiveContainer, 
  Legend,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { 
  Users, 
  UserPlus, 
  CheckCircle2, 
  AlertCircle, 
  TrendingUp, 
  ArrowUpRight,
  PhoneCall,
  Clock,
  RefreshCw
} from 'lucide-react';

const AdminDashboard: React.FC = () => {
  const [stats, setStats] = useState({
    totalLeads: 0,
    completedLeads: 0,
    activeEmployees: 0,
    totalCalls: 0,
    fakeCalls: 0
  });
  const [chartData, setChartData] = useState<any[]>([]);
  const [employeePerformance, setEmployeePerformance] = useState<any[]>([]);
  // Month-over-month change in new leads (%), computed from real data.
  // null = cannot be computed honestly (e.g. no leads last month), line hidden.
  const [leadsMoM, setLeadsMoM] = useState<number | null>(null);
  // B-F4: per-status lead counts for the pie (one slice per status).
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  // B-F3: loading / error state for the dashboard fetch.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    fetchStats();
  }, []);

  const fetchStats = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // B-F2/B-F3: head-count queries only — no rows are transferred, and any
      // query error now surfaces as a banner instead of silent zeros.
      const headCount = async (q: any): Promise<number> => {
        const { count, error } = await q;
        if (error) throw error;
        return count || 0;
      };

      // Basic counts
      const leadsCount = await headCount(supabase.from('leads').select('*', { count: 'exact', head: true }));
      const completedCount = await headCount(supabase.from('leads').select('*', { count: 'exact', head: true }).eq('status', 'Complete'));
      const employeesCount = await headCount(supabase.from('user_profiles').select('*', { count: 'exact', head: true }).eq('role', 'employee').eq('is_active', true));
      const callsCount = await headCount(supabase.from('call_attempts').select('*', { count: 'exact', head: true }));
      const fakeCallsCount = await headCount(supabase.from('call_attempts').select('*', { count: 'exact', head: true }).eq('fake_call', true));

      setStats({
        totalLeads: leadsCount,
        completedLeads: completedCount,
        activeEmployees: employeesCount,
        totalCalls: callsCount,
        fakeCalls: fakeCallsCount
      });

      // B-F4: per-status counts for the pie (head-count query per status).
      const PIE_STATUSES = ['Fresh', 'Not Connected', 'Interested', 'Not Interested', 'Follow-up'];
      const perStatus = await Promise.all(
        PIE_STATUSES.map((s) => headCount(supabase.from('leads').select('*', { count: 'exact', head: true }).eq('status', s)))
      );
      const counts: Record<string, number> = { Complete: completedCount };
      PIE_STATUSES.forEach((s, i) => { counts[s] = perStatus[i]; });
      setStatusCounts(counts);

      // Month-over-month change in new leads, from real created_date values.
      // A % change needs a non-zero last month; otherwise it is hidden.
      const monthKey = (d: string | null | undefined): string | null => {
        if (!d) return null;
        const m = /^(\d{4})-(\d{2})/.exec(d);
        if (m) return `${m[1]}-${m[2]}`;
        const parsed = new Date(d);
        return Number.isNaN(parsed.getTime())
          ? null
          : `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
      };
      const now = new Date();
      const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
      const { data: allLeadDates } = await supabase.from('leads').select('created_date');
      let thisCount = 0, lastCount = 0;
      (allLeadDates || []).forEach((l: any) => {
        const k = monthKey(l.created_date);
        if (k === thisMonth) thisCount++;
        else if (k === lastMonth) lastCount++;
      });
      setLeadsMoM(lastCount > 0 ? Math.round(((thisCount - lastCount) / lastCount) * 100) : null);

      // B-F2: Employee performance — small per-employee head-count queries
      // instead of loading all leads / call_attempts into the browser.
      // Genuine = total calls − fake calls (same as before: a null fake_call
      // counted as genuine, and total − fake preserves that exactly).
      const { data: emps, error: empsError } = await supabase.from('user_profiles').select('id,name').eq('role','employee').eq('is_active', true);
      if (empsError) throw empsError;
      if (emps) {
        const perf = await Promise.all(emps.map(async (emp: any) => {
          const [leads, completed, calls, fake] = await Promise.all([
            headCount(supabase.from('leads').select('*', { count: 'exact', head: true }).eq('assigned_to', emp.id)),
            headCount(supabase.from('leads').select('*', { count: 'exact', head: true }).eq('assigned_to', emp.id).eq('status', 'Complete')),
            headCount(supabase.from('call_attempts').select('*', { count: 'exact', head: true }).eq('user_id', emp.id)),
            headCount(supabase.from('call_attempts').select('*', { count: 'exact', head: true }).eq('user_id', emp.id).eq('fake_call', true)),
          ]);
          return { name: emp.name, leads, completed, genuine: calls - fake, fake };
        }));
        setEmployeePerformance(perf);
      }

      // Sample Chart Data
      // Real chart data: last 7 days from actual DB
      const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
      const today = new Date();
      const last7: any[] = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(today.getDate() - i);
        const start = new Date(d); start.setHours(0,0,0,0);
        const end   = new Date(d); end.setHours(23,59,59,999);
        last7.push({ label: days[d.getDay()], start: start.toISOString(), end: end.toISOString() });
      }

      const { data: allCalls7 } = await supabase
        .from('call_attempts').select('created_at, fake_call')
        .gte('created_at', last7[0].start).lte('created_at', last7[6].end);

      const { data: allComplete7 } = await supabase
        .from('leads').select('completed_date')
        .eq('status','Complete')
        .not('completed_date','is',null)
        .gte('completed_date', last7[0].start).lte('completed_date', last7[6].end);

      const chart = last7.map(day => ({
        name: day.label,
        calls: (allCalls7||[]).filter((c:any) => c.created_at >= day.start && c.created_at <= day.end && !c.fake_call).length,
        completions: (allComplete7||[]).filter((c:any) => c.completed_date >= day.start && c.completed_date <= day.end).length,
      }));
      setChartData(chart);
      setHasLoaded(true);

    } catch (error: any) {
      console.error('Stats error:', error);
      setLoadError(error?.message || 'Something went wrong while loading the dashboard.');
    } finally {
      setLoading(false);
    }
  };

  // B-F4: one pie slice per lead status, using the same palette as
  // LeadManagement.tsx STATUS_COLORS (hex equivalents of its Tailwind classes).
  const STATUS_PIE_COLORS: Record<string, string> = {
    'Fresh': '#0ea5e9',         // sky-500
    'Not Connected': '#64748b', // slate-500
    'Interested': '#22c55e',    // green-500
    'Not Interested': '#f97316',// orange-500
    'Follow-up': '#3b82f6',     // blue-500
    'Complete': '#10b981',      // emerald-500
  };
  const PIE_STATUS_ORDER = ['Fresh', 'Not Connected', 'Interested', 'Not Interested', 'Follow-up', 'Complete'];

  const pieData = PIE_STATUS_ORDER.map((status) => ({
    name: status,
    value: statusCounts[status] || 0,
  }));

  // B-F3: skeleton while the first load is in flight; a full error panel
  // (with Retry) when the first load fails, so a failed load never looks
  // like "0 leads / 0 calls". A failed refresh instead shows a banner
  // above the last loaded data.
  if (loading && !hasLoaded && !loadError) {
    return (
      <div className="space-y-8" aria-busy="true">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm animate-pulse">
              <div className="h-3 w-24 bg-slate-200 rounded mb-3" />
              <div className="h-8 w-20 bg-slate-200 rounded" />
              <div className="h-3 w-28 bg-slate-100 rounded mt-2" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
          <div className="col-span-4 bg-white rounded-xl border border-slate-200 shadow-sm h-[380px] animate-pulse">
            <div className="h-full w-full bg-slate-100 rounded-xl" />
          </div>
          <div className="col-span-3 bg-white rounded-xl border border-slate-200 shadow-sm h-[380px] animate-pulse">
            <div className="h-full w-full bg-slate-100 rounded-xl" />
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm h-64 animate-pulse">
          <div className="h-full w-full bg-slate-100 rounded-xl" />
        </div>
      </div>
    );
  }

  if (loadError && !hasLoaded) {
    return (
      <div className="bg-white rounded-xl border border-red-200 shadow-sm p-8 text-center">
        <AlertCircle className="h-8 w-8 text-red-500 mx-auto mb-3" />
        <h3 className="font-bold text-slate-800">Couldn't load the dashboard</h3>
        <p className="text-sm text-slate-500 mt-1">{loadError}</p>
        <button
          type="button"
          onClick={() => fetchStats()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-red-700"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* B-F3: Refresh re-runs the existing fetch */}
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => fetchStats()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Couldn't refresh the dashboard — showing the last loaded data. {loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchStats()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}
      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Leads</p>
            <ArrowUpRight className="h-4 w-4 text-slate-400" />
          </div>
          <p className="text-2xl font-bold text-slate-900">{stats.totalLeads.toLocaleString()}</p>
          {leadsMoM !== null && (
            <p className={`text-[10px] font-medium mt-1 uppercase tracking-tight ${leadsMoM >= 0 ? 'text-green-600' : 'text-red-500'}`}>
              {leadsMoM >= 0 ? `+${leadsMoM}%` : `${leadsMoM}%`} from last month
            </p>
          )}
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Genuine Calls</p>
            <PhoneCall className="h-4 w-4 text-blue-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900">{(stats.totalCalls - stats.fakeCalls).toLocaleString()}</p>
          {stats.totalCalls > 0 && (
            <p className="text-[10px] text-blue-600 font-medium mt-1 uppercase tracking-tight">
              {Math.round(((stats.totalCalls - stats.fakeCalls) / stats.totalCalls) * 100)}% of all calls
            </p>
          )}
        </div>
        <div className="bg-white p-4 rounded-xl border border-red-100 shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-semibold text-red-500 uppercase tracking-wider">Fake Calls (Alert)</p>
            <AlertCircle className="h-4 w-4 text-red-600" />
          </div>
          <p className="text-2xl font-bold text-red-600">{stats.fakeCalls.toLocaleString()}</p>
          <p className="text-[10px] text-red-400 font-medium mt-1 uppercase tracking-tight">Detected &lt; {FAKE_CALL_THRESHOLD_SECONDS}s duration</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Successful Closures</p>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900">{stats.completedLeads.toLocaleString()}</p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-7">
        {/* Call Activity Chart */}
        <Card className="col-span-4 rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <CardHeader className="bg-slate-50/30 border-b border-slate-100 mb-6">
            <CardTitle className="text-slate-800">Call Activity vs Completions</CardTitle>
            <CardDescription className="text-slate-500">Performance trend for the current week</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} />
                <RechartsTooltip 
                  contentStyle={{ backgroundColor: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0', boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)' }} 
                />
                <Legend iconType="circle" />
                <Bar dataKey="calls" name="Total Calls" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="completions" name="Completions" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Lead Distribution */}
        <Card className="col-span-3 rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <CardHeader className="bg-slate-50/30 border-b border-slate-100 mb-6">
            <CardTitle className="text-slate-800">Lead Status</CardTitle>
            <CardDescription className="text-slate-500">Breakdown by lead status</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={STATUS_PIE_COLORS[entry.name] || '#94a3b8'} />
                  ))}
                </Pie>
                <RechartsTooltip />
                <Legend iconType="circle" />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Employee Performance Table */}
      <Card className="rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h3 className="font-bold text-slate-700">Employee Performance</h3>
            <p className="text-xs text-slate-500">Real-time metrics per employee</p>
          </div>
        </div>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse min-w-[600px]">
              <thead>
                <tr className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                  <th className="p-4 uppercase tracking-wider text-[10px]">Employee</th>
                  <th className="p-4 uppercase tracking-wider text-[10px]">Assigned</th>
                  <th className="p-4 uppercase tracking-wider text-[10px]">Genuine Calls</th>
                  <th className="p-4 uppercase tracking-wider text-[10px]">Fake Calls</th>
                  <th className="p-4 uppercase tracking-wider text-[10px]">Completions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employeePerformance.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-slate-400">No performance data yet.</td>
                  </tr>
                ) : (
                  employeePerformance.map((emp, i) => (
                    <tr key={i} className="hover:bg-slate-50 transition-colors">
                      <td className="p-4 font-medium text-slate-900">{emp.name}</td>
                      <td className="p-4 text-slate-600">{emp.leads}</td>
                      <td className="p-4 text-emerald-600 font-bold">{emp.genuine}</td>
                      <td className="p-4 text-red-500 italic font-medium">{emp.fake}</td>
                      <td className="p-4 text-slate-900 font-medium">{emp.completed}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default AdminDashboard;
