import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { applyBps, buildSchedule, formatMinor, toMinor } from '@loanbook/shared';
import { Card, Empty, Field, Stat } from '../components/ui';
import { db, today, type Loan } from '../db/local';
import { getSession } from '../sync/session';
import { syncManager } from '../sync/manager';

export function NewLoan() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const client = useLiveQuery(() => db.clients.get(id), [id]);
  const products = useLiveQuery(() => db.products.toArray(), [], []);
  const [productCode, setProductCode] = useState('');
  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState('');
  const product = products.find((p) => p.code === productCode);
  let principal = 0;
  try { principal = amount ? toMinor(amount, product?.currency ?? 'USD') : 0; } catch { /* typing */ }
  const inRange = product && principal >= product.minPrincipal && principal <= product.maxPrincipal;
  const schedule = product && inRange ? buildSchedule(principal, product, today()) : [];
  if (!client) return <Empty>Client not found.</Empty>;

  const submit = async () => {
    if (!product || !inRange) return;
    const loanId = crypto.randomUUID();
    const row: Loan = {
      id: loanId, loanNo: null, clientId: client.id, clientCode: client.clientCode, groupCode: client.groupCode, productCode: product.code, officerCode: client.officerCode,
      principal, upfrontFee: applyBps(principal, product.upfrontFeeBps), currency: product.currency, purpose, status: 'APPLIED', appliedBy: getSession().actorId,
      schedule: [], outstandingPrincipal: 0, outstandingTotal: 0, dpd: 0, _pending: 1,
    };
    await db.transaction('rw', db.loans, db.outbox, async () => {
      await db.loans.put(row);
      await syncManager.enqueue('loan', 'apply', { id: loanId, clientId: client.id, productCode: product.code, principal, purpose }, { table: 'loans', id: loanId });
    });
    nav(`/loans/${loanId}`);
  };

  return (
    <Card title={`Loan application · ${client.clientCode}`}>
      <div className="form">
        <Field label="Product">
          <select value={productCode} onChange={(e) => setProductCode(e.target.value)}>
            <option value="">—</option>
            {products.map((p) => <option key={p.id} value={p.code}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Principal" hint={product ? `${formatMinor(product.minPrincipal, product.currency)} - ${formatMinor(product.maxPrincipal, product.currency)}` : undefined}>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Purpose"><input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. working capital" /></Field>
        {schedule.length > 0 && product && (
          <>
            <div className="grid">
              <Stat label="Instalment" value={formatMinor(schedule[0]!.principal + schedule[0]!.interest, product.currency)} />
              <Stat label="Total interest" value={formatMinor(schedule.reduce((a, s) => a + s.interest, 0), product.currency)} />
              <Stat label="Upfront fee" value={formatMinor(applyBps(principal, product.upfrontFeeBps), product.currency)} />
            </div>
            <p className="muted">{product.termCount} × {product.frequency.toLowerCase()} · {product.method.toLowerCase()} · {(product.annualRateBps / 100).toFixed(2)}% p.a. (preview from today; final dates set at disbursement)</p>
          </>
        )}
        <button className="primary" disabled={!inRange || purpose.length < 3} onClick={() => void submit()}>Submit application</button>
      </div>
    </Card>
  );
}
