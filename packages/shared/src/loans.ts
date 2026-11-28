import { z } from 'zod';
import { applyBps, roundHalfEven } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

export type Frequency = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
export type InterestMethod = 'FLAT' | 'DECLINING';

export interface LoanProduct {
  code: string;
  name: string;
  method: InterestMethod;
  annualRateBps: number;
  termCount: number;
  frequency: Frequency;
  minPrincipal: number;
  maxPrincipal: number;
  upfrontFeeBps: number;
  /** Daily penalty on overdue instalment amounts, after the grace period. */
  penaltyDailyBps: number;
  graceDays: number;
}

export const PERIODS_PER_YEAR: Record<Frequency, number> = { WEEKLY: 52, BIWEEKLY: 26, MONTHLY: 12 };

export function addPeriods(date: string, frequency: Frequency, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (frequency === 'MONTHLY') {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  } else {
    d.setUTCDate(d.getUTCDate() + n * (frequency === 'WEEKLY' ? 7 : 14));
  }
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface Installment {
  n: number;
  dueDate: string;
  principal: number;
  interest: number;
}

/**
 * Repayment schedule. FLAT charges interest on the original principal; DECLINING
 * uses an equal-payment annuity on the outstanding balance. Rounding residue is
 * absorbed by the last instalment so principal always sums exactly.
 */
export function buildSchedule(principal: number, p: Pick<LoanProduct, 'method' | 'annualRateBps' | 'termCount' | 'frequency'>, firstDueDate: string): Installment[] {
  const n = p.termCount;
  const periodRate = p.annualRateBps / 10_000 / PERIODS_PER_YEAR[p.frequency];
  const rows: Installment[] = [];
  if (p.method === 'FLAT') {
    const totalInterest = roundHalfEven(principal * periodRate * n);
    const basePrincipal = Math.floor(principal / n);
    const baseInterest = Math.floor(totalInterest / n);
    for (let i = 1; i <= n; i++) {
      const last = i === n;
      rows.push({
        n: i,
        dueDate: addPeriods(firstDueDate, p.frequency, i - 1),
        principal: last ? principal - basePrincipal * (n - 1) : basePrincipal,
        interest: last ? totalInterest - baseInterest * (n - 1) : baseInterest,
      });
    }
    return rows;
  }
  const payment = periodRate === 0 ? principal / n : (principal * periodRate) / (1 - (1 + periodRate) ** -n);
  let balance = principal;
  for (let i = 1; i <= n; i++) {
    const interest = roundHalfEven(balance * periodRate);
    const principalPart = i === n ? balance : Math.min(balance, roundHalfEven(payment) - interest);
    rows.push({ n: i, dueDate: addPeriods(firstDueDate, p.frequency, i - 1), principal: principalPart, interest });
    balance -= principalPart;
  }
  return rows;
}

export interface InstallmentState extends Installment {
  principalPaid: number;
  interestPaid: number;
  penaltyDue: number;
  penaltyPaid: number;
}

export function installmentOutstanding(i: InstallmentState): number {
  return i.principal - i.principalPaid + i.interest - i.interestPaid + i.penaltyDue - i.penaltyPaid;
}

/** Penalty accrued on an instalment's unpaid principal+interest as of a date. */
export function penaltyAsOf(i: InstallmentState, asOf: string, dailyBps: number, graceDays: number): number {
  const late = daysBetween(i.dueDate, asOf) - graceDays;
  if (late <= 0) return i.penaltyDue;
  const overdue = i.principal - i.principalPaid + i.interest - i.interestPaid;
  return Math.max(i.penaltyDue, applyBps(overdue, dailyBps * late));
}

export interface Allocation {
  n: number;
  penalty: number;
  interest: number;
  principal: number;
}

/**
 * Repayment waterfall (oldest instalment first): penalty → interest → principal.
 * Returns the updated schedule and what each instalment received.
 */
export function allocateRepayment(schedule: InstallmentState[], amount: number): { schedule: InstallmentState[]; allocations: Allocation[]; unapplied: number } {
  let left = amount;
  const allocations: Allocation[] = [];
  const next = schedule.map((s) => ({ ...s })).sort((a, b) => a.n - b.n);
  for (const s of next) {
    if (left <= 0) break;
    const a: Allocation = { n: s.n, penalty: 0, interest: 0, principal: 0 };
    a.penalty = Math.min(left, s.penaltyDue - s.penaltyPaid);
    left -= a.penalty;
    a.interest = Math.min(left, s.interest - s.interestPaid);
    left -= a.interest;
    a.principal = Math.min(left, s.principal - s.principalPaid);
    left -= a.principal;
    s.penaltyPaid += a.penalty;
    s.interestPaid += a.interest;
    s.principalPaid += a.principal;
    if (a.penalty || a.interest || a.principal) allocations.push(a);
  }
  return { schedule: next, allocations, unapplied: left };
}

/** Days past due of the oldest instalment with principal or interest outstanding. */
export function daysPastDue(schedule: InstallmentState[], asOf: string): number {
  const oldest = schedule
    .filter((s) => s.principal - s.principalPaid + s.interest - s.interestPaid > 0 && s.dueDate < asOf)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  return oldest ? daysBetween(oldest.dueDate, asOf) : 0;
}

/** PAR(x): share of outstanding principal on loans more than x days late, in basis points. */
export function portfolioAtRisk(loans: Array<{ outstandingPrincipal: number; dpd: number }>, threshold = 30): { atRisk: number; total: number; bps: number } {
  const total = loans.reduce((a, l) => a + l.outstandingPrincipal, 0);
  const atRisk = loans.filter((l) => l.dpd > threshold).reduce((a, l) => a + l.outstandingPrincipal, 0);
  return { atRisk, total, bps: total ? Math.round((atRisk * 10_000) / total) : 0 };
}

const placeholder = z.string().regex(/^[A-Z0-9_ -]{1,64}$/, 'Use a placeholder label such as CLIENT_000123');

export const clientRegisterSchema = z.object({ id: idSchema, clientCode: codeSchema, groupCode: codeSchema, label: placeholder });
export const loanApplySchema = z.object({ id: idSchema, clientId: idSchema, productCode: codeSchema, principal: z.number().int().positive(), purpose: z.string().min(3).max(200) });
export const loanDecisionSchema = z.object({ loanId: idSchema, decision: z.enum(['APPROVE', 'REJECT']), note: z.string().max(200).optional() });
export const loanDisburseSchema = z.object({ loanId: idSchema, disbursedOn: isoDateSchema, firstDueDate: isoDateSchema });
export const repaymentSchema = z.object({
  id: idSchema,
  loanId: idSchema,
  amount: z.number().int().positive(),
  collectedAt: z.string().datetime(),
  receiptNo: z.string().regex(/^[A-Z0-9-]{4,24}$/),
});
export const writeOffSchema = z.object({ loanId: idSchema, reason: z.string().min(5).max(200) });
