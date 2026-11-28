import type { Table } from 'dexie';
import type { CurrencyCode, InstallmentState, LoanProduct } from '@loanbook/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Product extends LoanProduct { id: string; currency: CurrencyCode }
export interface Client extends Pending { id: string; clientCode: string; groupCode: string; label: string; officerCode: string }
export interface Loan extends Pending {
  id: string;
  loanNo: string | null;
  clientId: string;
  clientCode: string;
  groupCode: string;
  productCode: string;
  officerCode: string;
  principal: number;
  upfrontFee: number;
  currency: CurrencyCode;
  purpose: string;
  status: 'APPLIED' | 'APPROVED' | 'REJECTED' | 'ACTIVE' | 'CLOSED' | 'WRITTEN_OFF';
  appliedBy: string;
  schedule: InstallmentState[];
  outstandingPrincipal: number;
  outstandingTotal: number;
  dpd: number;
}
export interface Repayment extends Pending { id: string; loanId: string; amount: number; receiptNo: string; collectedAt: string }

class LoanDb extends BaseDb {
  declare products: Table<Product, string>;
  declare clients: Table<Client, string>;
  declare loans: Table<Loan, string>;
  declare repayments: Table<Repayment, string>;

  constructor() {
    super('loanbook');
    this.version(1).stores({
      ...BASE_STORES,
      products: 'id',
      clients: 'id, clientCode, groupCode',
      loans: 'id, clientId, status, groupCode',
      repayments: 'id, loanId, collectedAt',
    });
  }
}

export const db = new LoanDb();

export const ENTITY_TABLES: Record<string, string> = {
  product: 'products',
  client: 'clients',
  loan: 'loans',
  repayment: 'repayments',
};

export const today = () => new Date().toISOString().slice(0, 10);

/** Amount due today or earlier (principal + interest + recorded penalties), minus pending local collections. */
export function dueNow(loan: Loan, pendingCollected: number, asOf = today()): number {
  const due = loan.schedule
    .filter((s) => s.dueDate <= asOf)
    .reduce((a, s) => a + s.principal - s.principalPaid + s.interest - s.interestPaid + s.penaltyDue - s.penaltyPaid, 0);
  return Math.max(0, due - pendingCollected);
}
