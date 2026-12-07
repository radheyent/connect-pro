import React, { useState, useEffect, useMemo } from 'react';
import { supabase, UserProfile } from '@/lib/supabase';
import { adminFetch } from '@/lib/adminApi';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { UserPlus, Mail, Lock, Phone, Pencil, Trash2, Clock, AlertTriangle, IdCard } from 'lucide-react';
import EmployeeDetailsDialog from '@/components/admin/EmployeeDetailsDialog';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';

const PAGE_SIZE = 20;

// user_profiles.employee_code is returned by /api/admin/employees/list
// (select '*') but is not on the shared UserProfile type — extend locally.
type EmployeeRow = UserProfile & { employee_code?: string | null };

const EmployeeManagement: React.FC = () => {
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    role: 'employee'
  });

  const [editTarget, setEditTarget] = useState<UserProfile | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<UserProfile | null>(null);
  const [editData, setEditData] = useState({ name: '', email: '', role: 'employee', password: '' });
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Disable / Enable confirm (B-F51)
  const [toggleTarget, setToggleTarget] = useState<EmployeeRow | null>(null);
  const [toggling, setToggling] = useState(false);

  // Search / filters / pagination (B-F53)
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);

  // B-F39: the last employee-list load error, shown as a banner (never
  // masked by a silent fallback — see fetchEmployees).
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetchEmployees();
  }, []);

  const fetchEmployees = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const { isSupabaseConfigured } = await import('@/lib/supabase');
      if (!isSupabaseConfigured) {
        setEmployees([
          { id: '1', name: 'Admin User', email: 'admin@connectpro.com', role: 'admin', is_active: true, created_at: new Date().toISOString() },
          { id: '2', name: 'Amit Kumar', email: 'amit@connectpro.com', role: 'employee', is_active: true, created_at: new Date().toISOString() },
          { id: '3', name: 'Rajesh M.', email: 'rajesh@connectpro.com', role: 'employee', is_active: true, created_at: new Date().toISOString() },
          { id: '4', name: 'Suresh', email: 'suresh@connectpro.com', role: 'field_boy', is_active: false, created_at: new Date().toISOString() },
        ] as any);
        return;
      }

      const res = await adminFetch('/api/admin/employees/list');
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Load failed');
      setEmployees(result.employees || []);
    } catch (error: any) {
      // B-F39: NO silent fallback to a direct user_profiles query here —
      // that masked admin-API outages and returned unenriched data (no
      // login email / last sign-in). A failed load shows an explicit
      // error instead, and the list is cleared so stale rows are not
      // mistaken for current data.
      const msg = error.message || 'Failed to fetch employees';
      setEmployees([]);
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateEmployee = async () => {
    if (!formData.name || !formData.email || !formData.password) {
      toast.error('Naam, email aur password sab required hain');
      return;
    }
    try {
      const res = await adminFetch('/api/admin/employees/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      const result = await res.json();
      if (!res.ok) throw new Error(result.error);

      toast.success('Employee created successfully');
      setIsAddModalOpen(false);
      setFormData({ name: '', email: '', password: '', role: 'employee' });
      fetchEmployees();
    } catch (error: any) {
      toast.error(error.message);
    }
  };

  // Disable / Enable — only ever runs after the confirm dialog (B-F51).
  // NOTE: there is no /api/admin/employees/toggle endpoint (only list/create/
  // update/delete exist), so this still writes directly to user_profiles.
  // Routing it through the admin API needs a new backend endpoint.
  const confirmToggleStatus = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      const { error } = await supabase
        .from('user_profiles')
        .update({ is_active: !toggleTarget.is_active })
        .eq('id', toggleTarget.id);

      if (error) throw error;
      toast.success(toggleTarget.is_active ? 'Employee disabled' : 'Employee enabled');
      setToggleTarget(null);
      fetchEmployees();
    } catch (error: any) {
      toast.error('Update failed');
    } finally {
      setToggling(false);
    }
  };

  const openEdit = (emp: UserProfile) => {
    setEditTarget(emp);
    setEditData({ name: emp.name, email: emp.email || '', role: emp.role, password: '' });
  };

  const handleUpdateEmployee = async () => {
    if (!editTarget) return;
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/employees/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editTarget.id,
          name: editData.name,
          role: editData.role,
          email: editData.email,
          password: editData.password || undefined,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);

      toast.success('Employee updated successfully');
      setEditTarget(null);
      fetchEmployees();
    } catch (error: any) {
      toast.error(error.message || 'Update fail ho gaya');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEmployee = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await adminFetch('/api/admin/employees/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteTarget.id }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);

      toast.success('Employee deleted');
      setDeleteTarget(null);
      fetchEmployees();
    } catch (error: any) {
      toast.error(error.message || 'Delete fail ho gaya');
    } finally {
      setDeleting(false);
    }
  };

  // ── Search / role + status filters / pagination (B-F53) ──────────────
  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((emp) => {
      if (roleFilter !== 'all' && emp.role !== roleFilter) return false;
      if (statusFilter === 'active' && !emp.is_active) return false;
      if (statusFilter === 'disabled' && emp.is_active) return false;
      if (!q) return true;
      return (
        emp.name.toLowerCase().includes(q) ||
        (emp.employee_code || '').toLowerCase().includes(q) ||
        (emp.email || '').toLowerCase().includes(q)
      );
    });
  }, [employees, search, roleFilter, statusFilter]);

  // Back to page 1 whenever the search or filters change
  useEffect(() => { setCurrentPage(1); }, [search, roleFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedEmployees = filteredEmployees.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">User Management</h2>
          <p className="text-sm text-slate-500">Manage accounts, roles, and system access</p>
        </div>
        <Button onClick={() => setIsAddModalOpen(true)} className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 shadow-sm">
          <UserPlus className="h-4 w-4 mr-2" /> Add Employee
        </Button>
      </div>

      {/* Search / filters (B-F53) */}
      <div className="border rounded-xl bg-white shadow-sm border-slate-200 p-3 flex flex-col sm:flex-row gap-3">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, employee code or email…"
          className="flex-1"
        />
        <Select value={roleFilter} onValueChange={setRoleFilter}>
          <SelectTrigger className="w-full sm:w-[180px]">
            <SelectValue placeholder="All roles" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            <SelectItem value="admin">Admin</SelectItem>
            <SelectItem value="employee">Employee</SelectItem>
            <SelectItem value="field_boy">Field Boy</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[180px]">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="disabled">Disabled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* B-F39: explicit load error — the list is empty on failure, so the
          admin never mistakes stale (or fallback) rows for current data. */}
      {loadError && !loading && (
        <div className="border border-red-200 bg-red-50 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <p className="text-sm text-red-700 flex items-center gap-2 flex-1">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span><strong>Could not load employees:</strong> {loadError}</span>
          </p>
          <Button variant="outline" size="sm" className="h-8 bg-white border-red-200 text-red-700 hover:bg-red-100 shrink-0" onClick={fetchEmployees}>
            Retry
          </Button>
        </div>
      )}

      <div className="border rounded-xl bg-white shadow-sm overflow-hidden border-slate-200">
        <div className="hidden md:block overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50 hover:bg-slate-50 border-b border-slate-200 text-slate-500">
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Employee Name</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Employee Code</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Email</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Role</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Status</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Joined</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider">Last Login</TableHead>
                <TableHead className="p-4 font-semibold uppercase text-[11px] tracking-wider text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-slate-100">
              {loading ? (
                <TableRow><TableCell colSpan={8} className="text-center py-20 text-slate-400">Loading employees...</TableCell></TableRow>
              ) : employees.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-20 text-slate-400">Koi employee nahi mila</TableCell></TableRow>
              ) : pagedEmployees.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-20 text-slate-400">No employees match the current filters</TableCell></TableRow>
              ) : pagedEmployees.map((emp) => (
                <TableRow key={emp.id} className={cn("hover:bg-slate-50 transition-colors", !emp.is_active && 'opacity-60 grayscale')}>
                  <TableCell className="p-4 font-medium text-slate-900">
                    <div className="flex items-center gap-3 cursor-pointer" onClick={() => setDetailsTarget(emp)} title="View full details">
                      <div className="h-9 w-9 rounded-full bg-slate-800 text-white flex items-center justify-center text-xs font-bold ring-2 ring-slate-100 shadow-inner shrink-0">
                          {emp.name.split(' ').map(n => n[0]).join('').toUpperCase()}
                      </div>
                      <div>
                        <p className="font-semibold">{emp.name}</p>
                        <p className="text-[10px] text-slate-400 font-mono">{emp.id.slice(0, 8)}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="p-4">
                    <span className="font-mono text-xs text-slate-700">{emp.employee_code || '—'}</span>
                  </TableCell>
                  <TableCell className="p-4">
                    <div className="flex items-center gap-1.5 text-xs text-slate-700">
                      <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                      <span className="font-mono">{emp.email || '—'}</span>
                    </div>
                    {emp.phone && (
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                        <Phone className="h-3 w-3 shrink-0" />
                        <span>{emp.phone}</span>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="p-4">
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ring-1 ring-inset",
                      emp.role === 'admin' ? "bg-slate-900 text-white ring-slate-800" :
                      emp.role === 'field_boy' ? "bg-blue-50 text-blue-700 ring-blue-100" :
                      "bg-slate-100 text-slate-600 ring-slate-200"
                    )}>
                      {emp.role.replace('_', ' ')}
                    </span>
                  </TableCell>
                  <TableCell className="p-4">
                    {emp.is_active ? (
                      <span className="flex items-center gap-1.5 text-xs text-green-600 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                        Active
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 text-xs text-slate-400 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-300"></span>
                        Disabled
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="p-4 text-xs text-slate-500">
                    {format(new Date(emp.created_at), 'dd MMM yyyy')}
                  </TableCell>
                  <TableCell className="p-4 text-xs text-slate-500">
                    {emp.last_sign_in_at ? (
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-400" />
                        {format(new Date(emp.last_sign_in_at), 'dd MMM, hh:mm a')}
                      </span>
                    ) : (
                      <span className="text-slate-300">Never</span>
                    )}
                  </TableCell>
                  <TableCell className="p-4 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-blue-600 hover:bg-blue-50"
                        onClick={() => setDetailsTarget(emp)}
                        title="Full details"
                      >
                        <IdCard className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        onClick={() => openEdit(emp)}
                        title="Edit"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className={cn(
                          "h-8 px-2.5 font-bold text-[11px] uppercase tracking-tight",
                          emp.is_active ? "text-red-500 hover:bg-red-50" : "text-green-600 hover:bg-green-50"
                        )}
                        onClick={() => setToggleTarget(emp)}
                      >
                        {emp.is_active ? 'Disable' : 'Enable'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-red-500 hover:bg-red-50"
                        onClick={() => setDeleteTarget(emp)}
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {/* Mobile List View */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading ? (
            <div className="p-8 text-center text-slate-400">Loading employees...</div>
          ) : employees.length === 0 ? (
            <div className="p-8 text-center text-slate-400">Koi employee nahi mila</div>
          ) : pagedEmployees.length === 0 ? (
            <div className="p-8 text-center text-slate-400">No employees match the current filters</div>
          ) : pagedEmployees.map((emp) => (
            <div key={emp.id} className={cn("p-4 flex flex-col gap-3", !emp.is_active && 'opacity-60 grayscale')}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0 cursor-pointer" onClick={() => setDetailsTarget(emp)}>
                  <div className="h-8 w-8 rounded-full bg-slate-800 text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                    {emp.name.split(' ').map(n => n[0]).join('').toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-slate-900 text-sm truncate">{emp.name}</h4>
                    <p className="text-[9px] text-slate-400 lowercase font-mono">{emp.role.replace('_', ' ')}</p>
                    {emp.employee_code && <p className="text-[10px] text-slate-400 font-mono">{emp.employee_code}</p>}
                  </div>
                </div>
                {emp.is_active ? (
                  <Badge className="bg-green-100 text-green-700 border-none text-[9px] h-4 shrink-0">Active</Badge>
                ) : (
                  <Badge variant="secondary" className="text-[9px] h-4 shrink-0">Disabled</Badge>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                <span className="font-mono truncate">{emp.email || '—'}</span>
              </div>

              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>Joined {format(new Date(emp.created_at), 'dd MMM yyyy')}</span>
                <span>{emp.last_sign_in_at ? `Last: ${format(new Date(emp.last_sign_in_at), 'dd MMM')}` : 'Never logged in'}</span>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[10px] font-bold uppercase flex-1 text-blue-600"
                  onClick={() => setDetailsTarget(emp)}
                >
                  <IdCard className="h-3 w-3 mr-1" /> Details
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[10px] font-bold uppercase flex-1"
                  onClick={() => openEdit(emp)}
                >
                  <Pencil className="h-3 w-3 mr-1" /> Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    "h-7 px-2 text-[9px] font-bold uppercase flex-1",
                    emp.is_active ? "text-red-500 border-red-100" : "text-green-600 border-green-100"
                  )}
                  onClick={() => setToggleTarget(emp)}
                >
                  {emp.is_active ? 'Disable' : 'Enable'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 w-7 p-0 text-red-500 border-red-100 shrink-0"
                  onClick={() => setDeleteTarget(emp)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        {/* Pagination (B-F53) */}
        {!loading && filteredEmployees.length > 0 && (
          <div className="p-4 border-t border-slate-100 bg-slate-50 text-[11px] flex items-center justify-between">
            <span className="text-slate-500 font-medium">
              {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredEmployees.length)} of {filteredEmployees.length}
            </span>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" className="h-7 px-3 bg-white text-[11px] font-bold border-slate-300"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={safePage === 1}>
                Prev
              </Button>
              <span className="h-7 px-3 flex items-center bg-blue-50 text-blue-700 text-[11px] font-bold border-blue-200 rounded-md border">
                {safePage} / {totalPages}
              </span>
              <Button variant="outline" size="sm" className="h-7 px-3 bg-white text-[11px] font-bold border-slate-300"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages}>
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Full details (profile, salary, documents) */}
      <EmployeeDetailsDialog
        employee={detailsTarget}
        onClose={() => setDetailsTarget(null)}
        onSaved={fetchEmployees}
      />

      {/* Add Modal */}
      <Dialog open={isAddModalOpen} onOpenChange={setIsAddModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add New Employee</DialogTitle>
            <DialogDescription>
              Create a new account and profile for staff.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Full Name</label>
              <Input
                value={formData.name}
                onChange={(e) => setFormData({...formData, name: e.target.value})}
                placeholder="John Doe"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({...formData, email: e.target.value})}
                  placeholder="john@example.com"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Temporary Password</label>
              <div className="relative">
                <Lock className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData({...formData, password: e.target.value})}
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Role</label>
              <Select value={formData.role} onValueChange={(v) => setFormData({...formData, role: v})}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="employee">Employee</SelectItem>
                  <SelectItem value="field_boy">Field Boy</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddModalOpen(false)}>Cancel</Button>
            <Button onClick={handleCreateEmployee}>Create Account</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Modal */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Employee</DialogTitle>
            <DialogDescription>
              Update details for {editTarget?.name}. Leave password blank to keep it unchanged.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Full Name</label>
              <Input
                value={editData.name}
                onChange={(e) => setEditData({...editData, name: e.target.value})}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  type="email"
                  value={editData.email}
                  onChange={(e) => setEditData({...editData, email: e.target.value})}
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">New Password (optional)</label>
              <div className="relative">
                <Lock className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-9"
                  type="password"
                  placeholder="Leave blank to keep current password"
                  value={editData.password}
                  onChange={(e) => setEditData({...editData, password: e.target.value})}
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Role</label>
              <Select value={editData.role} onValueChange={(v) => setEditData({...editData, role: v})}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="employee">Employee</SelectItem>
                  <SelectItem value="field_boy">Field Boy</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button onClick={handleUpdateEmployee} disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm Modal */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="h-5 w-5" /> Delete Employee
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete <strong>{deleteTarget?.name}</strong> ({deleteTarget?.email})?
              This will remove their login and profile completely. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button
              className="bg-red-600 hover:bg-red-700"
              onClick={handleDeleteEmployee}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Yes, Delete Permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disable / Enable Confirm Modal (B-F51) */}
      <Dialog open={!!toggleTarget} onOpenChange={(open) => !open && setToggleTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className={cn("flex items-center gap-2", toggleTarget?.is_active ? "text-red-600" : "text-green-600")}>
              <AlertTriangle className="h-5 w-5" /> {toggleTarget?.is_active ? 'Disable Employee' : 'Enable Employee'}
            </DialogTitle>
            <DialogDescription>
              {toggleTarget?.is_active ? (
                <>Are you sure you want to disable <strong>{toggleTarget?.name}</strong>{toggleTarget?.employee_code ? ` (${toggleTarget.employee_code})` : ''}? Their account will be marked Disabled and shown as disabled across the app. You can enable them again at any time.</>
              ) : (
                <>Are you sure you want to enable <strong>{toggleTarget?.name}</strong>{toggleTarget?.employee_code ? ` (${toggleTarget.employee_code})` : ''}? Their account will be marked Active again.</>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToggleTarget(null)}>Cancel</Button>
            <Button
              className={toggleTarget?.is_active ? "bg-red-600 hover:bg-red-700" : "bg-green-600 hover:bg-green-700"}
              onClick={confirmToggleStatus}
              disabled={toggling}
            >
              {toggling ? 'Saving...' : toggleTarget?.is_active ? 'Yes, Disable' : 'Yes, Enable'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default EmployeeManagement;
