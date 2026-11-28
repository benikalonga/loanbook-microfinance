import { Router } from 'express';
import { daysPastDue, portfolioAtRisk, type InstallmentState } from '@loanbook/shared';
import { pool } from '../db/pool';
import { ah, requireRole } from '../http/context';

export const domainRouter = Router();

/** Portfolio quality per officer: outstanding, PAR1/PAR30/PAR90 (basis points), active loans. */
domainRouter.get(
  '/reports/portfolio',
  requireRole('CREDIT_MANAGER'),
  ah(async (_req, res) => {
    const loans: any[] = await pool.query("SELECT id, officer_code FROM loans WHERE loan_status = 'ACTIVE'");
    const inst: any[] = await pool.query(
      "SELECT i.* FROM installments i JOIN loans l ON l.id = i.loan_id WHERE l.loan_status = 'ACTIVE' ORDER BY i.loan_id, i.n",
    );
    const today = new Date().toISOString().slice(0, 10);
    const byLoan = new Map<string, InstallmentState[]>();
    for (const r of inst) {
      const list = byLoan.get(r.loan_id) ?? [];
      list.push({ n: r.n, dueDate: r.due_date, principal: r.principal, interest: r.interest, principalPaid: r.principal_paid, interestPaid: r.interest_paid, penaltyDue: r.penalty_due, penaltyPaid: r.penalty_paid });
      byLoan.set(r.loan_id, list);
    }
    const perOfficer = new Map<string, Array<{ outstandingPrincipal: number; dpd: number }>>();
    for (const l of loans) {
      const s = byLoan.get(l.id) ?? [];
      const entry = { outstandingPrincipal: s.reduce((a, x) => a + x.principal - x.principalPaid, 0), dpd: daysPastDue(s, today) };
      perOfficer.set(l.officer_code, [...(perOfficer.get(l.officer_code) ?? []), entry]);
    }
    const all = [...perOfficer.values()].flat();
    res.json({
      asOf: today,
      total: { loans: all.length, par1: portfolioAtRisk(all, 0), par30: portfolioAtRisk(all, 30), par90: portfolioAtRisk(all, 90) },
      officers: [...perOfficer.entries()].map(([officer, ls]) => ({ officer, loans: ls.length, par30: portfolioAtRisk(ls, 30) })),
    });
  }),
);

/** Collections due in a date range, grouped by officer and solidarity group. */
domainRouter.get(
  '/reports/collections-due',
  ah(async (req, res) => {
    const to = typeof req.query.to === 'string' ? req.query.to : new Date().toISOString().slice(0, 10);
    const rows = await pool.query(
      `SELECT l.officer_code, c.group_code, COUNT(DISTINCT l.id) AS loans,
              CAST(SUM(i.principal - i.principal_paid + i.interest - i.interest_paid) AS SIGNED) AS amount_due
       FROM installments i JOIN loans l ON l.id = i.loan_id JOIN clients c ON c.id = l.client_id
       WHERE l.loan_status = 'ACTIVE' AND i.due_date <= ? AND (i.principal_paid < i.principal OR i.interest_paid < i.interest)
       GROUP BY l.officer_code, c.group_code ORDER BY l.officer_code, c.group_code`,
      [to],
    );
    res.json({ to, groups: rows });
  }),
);
