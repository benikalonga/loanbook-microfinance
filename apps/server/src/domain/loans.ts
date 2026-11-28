import {
  allocateRepayment,
  applyBps,
  buildSchedule,
  clientRegisterSchema,
  daysPastDue,
  installmentOutstanding,
  loanApplySchema,
  loanDecisionSchema,
  loanDisburseSchema,
  penaltyAsOf,
  repaymentSchema,
  writeOffSchema,
  type InstallmentState,
} from '@loanbook/shared';
import type { Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

function role(ctx: RequestContext, ...roles: string[]) {
  if (!roles.some((r) => ctx.roles.includes(r))) throw new DomainError(`Requires role ${roles.join(' or ')}`, 'FORBIDDEN');
}

function officerOf(ctx: RequestContext): string {
  const code = ctx.scopes[0];
  invariant(code, 'Device has no loan-officer scope');
  return code;
}

async function scheduleOf(conn: Conn, loanId: string, lock = false): Promise<InstallmentState[]> {
  const rows = await conn.query(`SELECT * FROM installments WHERE loan_id = ? ORDER BY n${lock ? ' FOR UPDATE' : ''}`, [loanId]);
  return rows.map((r: any) => ({
    n: r.n, dueDate: r.due_date, principal: r.principal, interest: r.interest,
    principalPaid: r.principal_paid, interestPaid: r.interest_paid, penaltyDue: r.penalty_due, penaltyPaid: r.penalty_paid,
  }));
}

export async function loanChange(conn: Conn, id: string): Promise<Change> {
  const [l] = await conn.query('SELECT l.*, c.client_code, c.group_code FROM loans l JOIN clients c ON c.id = l.client_id WHERE l.id = ?', [id]);
  const schedule = await scheduleOf(conn, id);
  const today = new Date().toISOString().slice(0, 10);
  const outstandingPrincipal = schedule.reduce((a, s) => a + s.principal - s.principalPaid, 0);
  return {
    entity: 'loan',
    id,
    scope: l.officer_code,
    data: {
      id, loanNo: l.loan_no, clientId: l.client_id, clientCode: l.client_code, groupCode: l.group_code, productCode: l.product_code,
      officerCode: l.officer_code, principal: l.principal, upfrontFee: l.upfront_fee, currency: l.currency, purpose: l.purpose, status: l.loan_status,
      appliedBy: l.applied_by, decidedBy: l.decided_by, disbursedOn: l.disbursed_on, closedOn: l.closed_on,
      schedule, outstandingPrincipal, outstandingTotal: schedule.reduce((a, s) => a + installmentOutstanding(s), 0), dpd: l.loan_status === 'ACTIVE' ? daysPastDue(schedule, today) : 0,
    },
  };
}

async function lockLoan(conn: Conn, id: string) {
  const [l] = await conn.query('SELECT * FROM loans WHERE id = ? FOR UPDATE', [id]);
  if (!l) throw new NotFoundError('Loan');
  return l;
}

const registerClient = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'OFFICER');
  const c = clientRegisterSchema.parse(data);
  const officer = officerOf(ctx);
  const [dup] = await conn.query('SELECT id FROM clients WHERE client_code = ?', [c.clientCode]);
  if (dup) throw new ConflictError(`Client code ${c.clientCode} already registered`);
  await conn.query('INSERT INTO clients (id, client_code, group_code, label, officer_code) VALUES (?, ?, ?, ?, ?)', [c.id, c.clientCode, c.groupCode, c.label, officer]);
  return [{ entity: 'client', id: c.id, scope: officer, data: { ...c, officerCode: officer } }];
};

const apply = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'OFFICER');
  const a = loanApplySchema.parse(data);
  const [client] = await conn.query('SELECT * FROM clients WHERE id = ? FOR UPDATE', [a.clientId]);
  if (!client) throw new NotFoundError('Client');
  invariant(ctx.scopes.includes(client.officer_code), 'Client belongs to another loan officer');
  const [p] = await conn.query('SELECT * FROM loan_products WHERE code = ?', [a.productCode]);
  invariant(p, `Unknown product ${a.productCode}`);
  invariant(a.principal >= p.min_principal && a.principal <= p.max_principal, `Principal must be between ${p.min_principal} and ${p.max_principal}`);
  const [open] = await conn.query("SELECT loan_no FROM loans WHERE client_id = ? AND loan_status IN ('APPLIED', 'APPROVED', 'ACTIVE')", [client.id]);
  invariant(!open, `Client already has an open loan (${open?.loan_no})`);
  const [{ n }] = await conn.query('SELECT COUNT(*) AS n FROM loans');
  await conn.query(
    'INSERT INTO loans (id, loan_no, client_id, product_code, officer_code, principal, upfront_fee, currency, purpose, applied_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [a.id, `LN-${String(Number(n) + 1).padStart(6, '0')}`, client.id, p.code, client.officer_code, a.principal, applyBps(a.principal, p.upfront_fee_bps), p.currency, a.purpose, ctx.actorId],
  );
  return [await loanChange(conn, a.id)];
};

const decide = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'CREDIT_MANAGER');
  const d = loanDecisionSchema.parse(data);
  const l = await lockLoan(conn, d.loanId);
  invariant(l.loan_status === 'APPLIED', `Loan is ${l.loan_status}`);
  invariant(l.applied_by !== ctx.actorId, 'Four-eyes rule: the originating officer cannot approve');
  await conn.query('UPDATE loans SET loan_status = ?, decided_by = ?, decision_note = ? WHERE id = ?', [d.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', ctx.actorId, d.note ?? null, l.id]);
  return [await loanChange(conn, l.id)];
};

const disburse = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'CREDIT_MANAGER', 'TELLER');
  const d = loanDisburseSchema.parse(data);
  const l = await lockLoan(conn, d.loanId);
  invariant(l.loan_status === 'APPROVED', `Loan is ${l.loan_status}`);
  invariant(d.firstDueDate > d.disbursedOn, 'First due date must be after disbursement');
  const [p] = await conn.query('SELECT * FROM loan_products WHERE code = ?', [l.product_code]);
  const schedule = buildSchedule(l.principal, { method: p.interest_method, annualRateBps: p.annual_rate_bps, termCount: p.term_count, frequency: p.frequency }, d.firstDueDate);
  for (const s of schedule) {
    await conn.query('INSERT INTO installments (loan_id, n, due_date, principal, interest) VALUES (?, ?, ?, ?, ?)', [l.id, s.n, s.dueDate, s.principal, s.interest]);
  }
  await conn.query("UPDATE loans SET loan_status = 'ACTIVE', disbursed_on = ? WHERE id = ?", [d.disbursedOn, l.id]);
  return [await loanChange(conn, l.id)];
};

const collect = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'OFFICER', 'TELLER');
  const r = repaymentSchema.parse(data);
  const l = await lockLoan(conn, r.loanId);
  invariant(ctx.roles.includes('TELLER') || ctx.scopes.includes(l.officer_code), 'Loan belongs to another loan officer');
  invariant(l.loan_status === 'ACTIVE', `Loan is ${l.loan_status}`);
  const [dupReceipt] = await conn.query('SELECT id FROM repayments WHERE receipt_no = ?', [r.receiptNo]);
  if (dupReceipt) throw new ConflictError(`Receipt ${r.receiptNo} was already used`);
  const [p] = await conn.query('SELECT penalty_daily_bps, grace_days FROM loan_products WHERE code = ?', [l.product_code]);

  // Accrue penalties up to the collection date (the field date, not the sync date).
  const asOf = r.collectedAt.slice(0, 10);
  let schedule = (await scheduleOf(conn, l.id, true)).map((s) => ({ ...s, penaltyDue: penaltyAsOf(s, asOf, p.penalty_daily_bps, p.grace_days) }));
  const outstanding = schedule.reduce((a, s) => a + installmentOutstanding(s), 0);
  invariant(r.amount <= outstanding, `Amount exceeds the outstanding balance of ${outstanding}`);
  const result = allocateRepayment(schedule, r.amount);
  schedule = result.schedule;
  for (const s of schedule) {
    await conn.query('UPDATE installments SET principal_paid = ?, interest_paid = ?, penalty_due = ?, penalty_paid = ? WHERE loan_id = ? AND n = ?', [
      s.principalPaid, s.interestPaid, s.penaltyDue, s.penaltyPaid, l.id, s.n,
    ]);
  }
  if (schedule.every((s) => installmentOutstanding(s) === 0)) await conn.query("UPDATE loans SET loan_status = 'CLOSED', closed_on = ? WHERE id = ?", [asOf, l.id]);
  await conn.query('INSERT INTO repayments (id, loan_id, amount, receipt_no, allocations, collected_at, collected_by, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    r.id, l.id, r.amount, r.receiptNo, JSON.stringify(result.allocations), r.collectedAt.slice(0, 23).replace('T', ' '), ctx.actorId, ctx.deviceId,
  ]);
  return [await loanChange(conn, l.id), { entity: 'repayment', id: r.id, scope: l.officer_code, data: { ...r, allocations: result.allocations, collectedBy: ctx.actorId } }];
};

const writeOff = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  role(ctx, 'CREDIT_MANAGER');
  const w = writeOffSchema.parse(data);
  const l = await lockLoan(conn, w.loanId);
  invariant(l.loan_status === 'ACTIVE', `Loan is ${l.loan_status}`);
  const dpd = daysPastDue(await scheduleOf(conn, l.id), new Date().toISOString().slice(0, 10));
  invariant(dpd >= 180, `Write-off policy requires 180+ days past due (currently ${dpd})`);
  await conn.query("UPDATE loans SET loan_status = 'WRITTEN_OFF', closed_on = CURDATE(), decision_note = ? WHERE id = ?", [w.reason, l.id]);
  return [await loanChange(conn, l.id)];
};

export const loanCommands: CommandRegistry = {
  'client.register': registerClient,
  'loan.apply': apply,
  'loan.decide': decide,
  'loan.disburse': disburse,
  'repayment.collect': collect,
  'loan.writeOff': writeOff,
};
