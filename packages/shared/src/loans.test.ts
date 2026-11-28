import { describe, expect, it } from 'vitest';
import { addPeriods, allocateRepayment, buildSchedule, daysPastDue, penaltyAsOf, portfolioAtRisk, type InstallmentState } from './loans';

const state = (rows: ReturnType<typeof buildSchedule>): InstallmentState[] => rows.map((r) => ({ ...r, principalPaid: 0, interestPaid: 0, penaltyDue: 0, penaltyPaid: 0 }));

describe('addPeriods', () => {
  it('clamps month ends', () => {
    expect(addPeriods('2026-01-31', 'MONTHLY', 1)).toBe('2026-02-28');
    expect(addPeriods('2026-01-05', 'WEEKLY', 2)).toBe('2026-01-19');
  });
});

describe('buildSchedule', () => {
  it('flat interest sums exactly', () => {
    const s = buildSchedule(100_000, { method: 'FLAT', annualRateBps: 2400, termCount: 12, frequency: 'MONTHLY' }, '2026-02-01');
    expect(s).toHaveLength(12);
    expect(s.reduce((a, r) => a + r.principal, 0)).toBe(100_000);
    expect(s.reduce((a, r) => a + r.interest, 0)).toBe(24_000);
    expect(s[11]!.dueDate).toBe('2027-01-01');
  });

  it('declining balance amortises to zero with level payments', () => {
    const s = buildSchedule(100_000, { method: 'DECLINING', annualRateBps: 2400, termCount: 12, frequency: 'MONTHLY' }, '2026-02-01');
    expect(s.reduce((a, r) => a + r.principal, 0)).toBe(100_000);
    expect(s[0]!.interest).toBe(2_000);
    const totals = s.slice(0, 11).map((r) => r.principal + r.interest);
    expect(new Set(totals).size).toBe(1); // level instalments (last absorbs rounding)
    expect(s[11]!.interest).toBeLessThan(s[0]!.interest);
  });
});

describe('repayment waterfall', () => {
  it('pays penalty, then interest, then principal, oldest first', () => {
    const s = state(buildSchedule(1_000, { method: 'FLAT', annualRateBps: 1200, termCount: 2, frequency: 'MONTHLY' }, '2026-01-01'));
    s[0]!.penaltyDue = 10;
    const r = allocateRepayment(s, 530);
    expect(r.allocations[0]).toEqual({ n: 1, penalty: 10, interest: 10, principal: 500 });
    expect(r.allocations[1]).toEqual({ n: 2, penalty: 0, interest: 10, principal: 0 });
    expect(r.unapplied).toBe(0);
  });

  it('computes penalties after grace and days past due', () => {
    const [i] = state(buildSchedule(1_000, { method: 'FLAT', annualRateBps: 0, termCount: 1, frequency: 'MONTHLY' }, '2026-01-01'));
    expect(penaltyAsOf(i!, '2026-01-03', 10, 3)).toBe(0);
    expect(penaltyAsOf(i!, '2026-01-14', 10, 3)).toBe(10);
    expect(daysPastDue([i!], '2026-01-31')).toBe(30);
  });

  it('computes PAR30', () => {
    expect(portfolioAtRisk([{ outstandingPrincipal: 700, dpd: 0 }, { outstandingPrincipal: 300, dpd: 45 }]).bps).toBe(3000);
  });
});
