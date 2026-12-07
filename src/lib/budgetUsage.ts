// ── Monthly budget "used" — ONE definition, used everywhere (review D-E5) ──
// "Used" = conveyance + employee-expenses, approved + pending (everything
// except rejected), EXCLUDING collected credit — credit is money coming in,
// not money spent. Every page that shows or enforces a monthly budget must
// use these helpers, so the same person can never look under-budget in one
// place and over-budget in another.
//
// Pages using it: BudgetPage (admin), EmployeeExpensesPage,
// MyConveyancePage (field boy), SaleClosureExpenseModal, ExpensesPage.

export interface FieldExpenseLike {
  conveyance_amount?: number | string | null;
  status?: string | null;
}

export interface EmployeeExpenseLike {
  amount?: number | string | null;
  status?: string | null;
}

const isCounted = (status?: string | null) => status !== 'rejected';

/** Conveyance part of "used" — field_expenses, pending + approved only. */
export function fieldExpensesUsage(rows: readonly FieldExpenseLike[]): number {
  return rows
    .filter((r) => isCounted(r.status))
    .reduce((s, r) => s + (Number(r.conveyance_amount) || 0), 0);
}

/** Employee-expenses part of "used" — employee_expenses, pending + approved only. */
export function employeeExpensesUsage(rows: readonly EmployeeExpenseLike[]): number {
  return rows
    .filter((r) => isCounted(r.status))
    .reduce((s, r) => s + (Number(r.amount) || 0), 0);
}

/** Total monthly budget "used" for one person. */
export function totalBudgetUsage(
  fieldRows: readonly FieldExpenseLike[],
  empRows: readonly EmployeeExpenseLike[],
): number {
  return fieldExpensesUsage(fieldRows) + employeeExpensesUsage(empRows);
}
