import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabaseSales, isSalesConfigured, salesEmployeeFilter, type SalesRecord } from '@/lib/supabaseSales';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { IndianRupee, ChevronLeft, ChevronRight, Filter, Calendar, Search, BarChart3 } from 'lucide-react';

/* ─────────────────────────────────────────────────────────────
   Employee / Field Boy — My Sales (shared by both roles)
   File: src/components/sales/MySalesView.tsx

   PRIVACY RULE — this is the whole point of this component:
   every query is scoped with salesEmployeeFilter() to
   .eq('employee_id', <the logged-in user's UUID>). The user
   can never see another employee's rows, because the filter is
   in the database query, not just hidden in the UI.
   A field boy whose name appears in a row's "Closed By" but
   who is NOT the row's Employee does NOT see that row — only
   Employee = own id counts. Columns match the All_Sales_Data
   sheet: Date | Employee | Closed By | CustomerName |
   CustomerNo | ActivationType (MNP / New / P2P — P2P = prepaid to postpaid) | Remarks |
   Final Remarks | Revenue (may be negative) |
   Revenue Remakrs [sic].
   ───────────────────────────────────────────────────────────── */

const PAGE_SIZE = 20;
const currentMonth = () => new Date().toISOString().slice(0, 7);
const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split('-').map(Number);
  return [new Date(y, m - 1, 1).toISOString().slice(0, 10), new Date(y, m, 1).toISOString().slice(0, 10)];
};
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type SortKey = 'date_desc' | 'date_asc' | 'revenue_desc';

const MySalesView: React.FC = () => {
  const { user, profile } = useAuth();
  const [rows, setRows] = useState<SalesRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ count: 0, revenue: 0, mnp: 0, newCount: 0, p2p: 0 });

  const [month, setMonth] = useState(currentMonth());
  const [allMonths, setAllMonths] = useState(false);
  const [activationFilter, setActivationFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('date_desc');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  const range = useMemo((): [string, string] | null => {
    if (allMonths) return null;
    return monthRange(month);
  }, [allMonths, month]);

  const periodLabel = useMemo(() => {
    if (allMonths) return 'All months';
    return format(new Date(`${month}-01T00:00:00`), 'MMMM yyyy');
  }, [allMonths, month]);

  const isAdmin = profile?.role === 'admin';

  const fetchData = useCallback(async () => {
    if (!isSalesConfigured || !user) { setLoading(false); return; }
    setLoading(true);
    try {
      let query = salesEmployeeFilter(
        supabaseSales.from('sales_records').select('*', { count: 'exact' }),
        user.id, isAdmin
      );
      if (range) query = query.gte('sale_date', range[0]).lte('sale_date', range[1]);
      if (activationFilter !== 'all') query = query.eq('activation_type', activationFilter);
      const q = search.trim();
      if (q) {
        const safe = escapeLike(q);
        query = query.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%`);
      }
      if (sort === 'date_asc') query = query.order('sale_date', { ascending: true });
      else if (sort === 'revenue_desc') query = query.order('revenue', { ascending: false });
      else query = query.order('sale_date', { ascending: false });
      query = query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

      const fetchSummaryRows = async () => {
        const all: Array<{ revenue: number | null; activation_type: string | null }> = [];
        let from = 0;
        for (;;) {
          let s = salesEmployeeFilter(
            supabaseSales.from('sales_records').select('revenue,activation_type'),
            user.id, isAdmin
          );
          if (range) s = s.gte('sale_date', range[0]).lte('sale_date', range[1]);
          if (activationFilter !== 'all') s = s.eq('activation_type', activationFilter);
          if (q) {
            const safe = escapeLike(q);
            s = s.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${safe}%,remarks.ilike.%${safe}%,final_remarks.ilike.%${safe}%,closed_by.ilike.%${safe}%`);
          }
          const { data, error } = await s.range(from, from + 999);
          if (error) throw error;
          const batch = (data || []) as typeof all;
          all.push(...batch);
          if (batch.length < 1000) break;
          from += 1000;
        }
        return all;
      };

      const [listRes, summaryRows] = await Promise.all([query, fetchSummaryRows()]);
      setRows((listRes.data as SalesRecord[]) || []);
      setTotal(listRes.count ?? 0);
      setSummary({
        count: summaryRows.length,
        revenue: summaryRows.reduce((a, r) => a + (Number(r.revenue) || 0), 0),
        mnp: summaryRows.filter((r) => r.activation_type === 'MNP').length,
        newCount: summaryRows.filter((r) => r.activation_type === 'New').length,
        p2p: summaryRows.filter((r) => r.activation_type === 'P2P').length,
      });
    } catch (e: any) {
      toast.error('Failed to load your sales: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, range, activationFilter, search, sort, page]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (!isSalesConfigured) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold dark:text-white">My Sales</h1>
        <Card><CardContent className="p-6 text-sm text-slate-500">
          Sales project is not configured yet — please ask Admin to set it up (see SALES_SETUP.md).
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold dark:text-white">My Sales</h1>
        <p className="text-xs text-slate-500 mt-0.5">{periodLabel} — only your own sales are shown here</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: `My Sales (${periodLabel})`, value: String(summary.count), icon: BarChart3, color: 'text-blue-600', bg: 'bg-blue-50 dark:bg-blue-950/30' },
          { label: 'My Total Revenue', value: `₹${summary.revenue.toFixed(0)}`, icon: IndianRupee, color: 'text-green-600', bg: 'bg-green-50 dark:bg-green-950/30' },
          { label: 'MNP', value: String(summary.mnp), icon: BarChart3, color: 'text-purple-600', bg: 'bg-purple-50 dark:bg-purple-950/30' },
          { label: 'New', value: String(summary.newCount), icon: BarChart3, color: 'text-orange-600', bg: 'bg-orange-50 dark:bg-orange-950/30' },
          { label: 'P2P', value: String(summary.p2p), icon: BarChart3, color: 'text-teal-600', bg: 'bg-teal-50 dark:bg-teal-950/30' },
        ].map(({ label, value, icon: Icon, color, bg }) => (
          <Card key={label} className={`border-0 ${bg}`}>
            <CardContent className="p-3 sm:p-4">
              <Icon className={`h-4 w-4 ${color} mb-1.5`} />
              <p className={`text-lg sm:text-2xl font-black ${color}`}>{value}</p>
              <p className="text-[10px] sm:text-xs text-slate-500 mt-0.5">{label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Input
            placeholder="Search customer / phone / remarks / closed by…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); setSearch(searchInput); } }}
            className="h-9 text-sm"
          />
        </div>
        <Button size="sm" onClick={() => { setPage(1); setSearch(searchInput); }} className="h-9">
          <Search className="h-4 w-4 mr-1" /> Search
        </Button>
        <Button variant={showFilters ? 'default' : 'outline'} size="sm" onClick={() => setShowFilters((v) => !v)} className="h-9 gap-2">
          <Filter className="h-4 w-4" /> Filters
        </Button>
        <span className="text-xs text-slate-400 ml-auto">{total} sales · Page {page} of {totalPages}</span>
      </div>

      {showFilters && (
        <Card>
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 flex items-center gap-1"><Calendar className="h-3 w-3" /> Month</label>
                <Input type="month" value={month} disabled={allMonths}
                  onChange={(e) => { if (e.target.value) { setMonth(e.target.value); setPage(1); } }} />
                <label className="flex items-center gap-2 mt-2 text-xs text-slate-600">
                  <input type="checkbox" checked={allMonths} onChange={(e) => { setAllMonths(e.target.checked); setPage(1); }} />
                  All months
                </label>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Activation Type</label>
                <Select value={activationFilter} onValueChange={(v) => { setActivationFilter(v); setPage(1); }}>
                  <SelectTrigger className="w-full h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All (MNP + New + P2P)</SelectItem>
                    <SelectItem value="MNP">MNP</SelectItem>
                    <SelectItem value="New">New</SelectItem>
                    <SelectItem value="P2P">P2P (prepaid to postpaid)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 mb-1 block">Sort by</label>
                <select value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setPage(1); }}
                  className="w-full h-9 rounded-md border border-input bg-transparent px-2 text-sm">
                  <option value="date_desc">Date — newest first</option>
                  <option value="date_asc">Date — oldest first</option>
                  <option value="revenue_desc">Revenue — high to low</option>
                </select>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-slate-400">Loading...</div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <BarChart3 className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-slate-400 text-sm">No sales found for these filters</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-400 border-b bg-slate-50 dark:bg-slate-900">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Closed By</th>
                  <th className="py-2.5 px-3">Activation</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700 last:border-0">
                    <td className="py-2.5 px-3 whitespace-nowrap">{r.sale_date}</td>
                    <td className="py-2.5 px-3">{r.customer_name || '—'}{r.customer_phone ? <span className="block text-xs text-slate-400">{r.customer_phone}</span> : null}</td>
                    <td className="py-2.5 px-3">{r.closed_by || '—'}</td>
                    <td className="py-2.5 px-3"><span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded-full border bg-slate-100 text-slate-600 border-slate-200">{r.activation_type || '—'}</span></td>
                    <td className="py-2.5 px-3 text-right font-bold">₹{Number(r.revenue || 0).toFixed(0)}</td>
                    <td className="py-2.5 px-3 text-xs">{r.remarks || '—'}{r.final_remarks ? <span className="block text-slate-400">{r.final_remarks}</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Previous
          </Button>
          <span className="text-xs text-slate-400">Page {page} of {totalPages} ({total} sales)</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
            Next <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      )}
    </div>
  );
};

export default MySalesView;
