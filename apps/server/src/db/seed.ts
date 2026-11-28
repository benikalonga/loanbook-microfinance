import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/** Illustrative products and placeholder clients (no names, IDs or contacts). */
async function main(): Promise<void> {
  await withTx(async (conn) => {
    const products = [
      ['GRP_WEEKLY', 'Group loan - weekly', 'FLAT', 3000, 16, 'WEEKLY', 50_00, 1_000_00, 200, 20, 3],
      ['SME_MONTHLY', 'Small business - monthly', 'DECLINING', 2400, 12, 'MONTHLY', 500_00, 10_000_00, 150, 10, 5],
      ['AGRI_BIWEEKLY', 'Agri input - biweekly', 'DECLINING', 1800, 10, 'BIWEEKLY', 100_00, 3_000_00, 100, 10, 7],
    ] as const;
    for (const [code, name, method, rate, term, freq, min, max, fee, pen, grace] of products) {
      await conn.query('INSERT IGNORE INTO loan_products VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [code, name, method, rate, term, freq, min, max, fee, pen, grace, 'USD']);
      await emit(conn, [{ entity: 'product', id: code, data: { id: code, code, name, method, annualRateBps: rate, termCount: term, frequency: freq, minPrincipal: min, maxPrincipal: max, upfrontFeeBps: fee, penaltyDailyBps: pen, graceDays: grace, currency: 'USD' } }]);
    }
    for (const officer of ['OFF_001', 'OFF_002']) {
      for (let i = 1; i <= 8; i++) {
        const code = `CL-${officer.slice(-3)}-${String(i).padStart(4, '0')}`;
        const [exists] = await conn.query('SELECT id FROM clients WHERE client_code = ?', [code]);
        if (exists) continue;
        const id = randomUUID();
        const group = `GRP_${officer.slice(-3)}_${i <= 4 ? 'A' : 'B'}`;
        await conn.query('INSERT INTO clients (id, client_code, group_code, label, officer_code) VALUES (?, ?, ?, ?, ?)', [id, code, group, `CLIENT_${code.slice(3)}`, officer]);
        await emit(conn, [{ entity: 'client', id, scope: officer, data: { id, clientCode: code, groupCode: group, label: `CLIENT_${code.slice(3)}`, officerCode: officer } }]);
      }
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
