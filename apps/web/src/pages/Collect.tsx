import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatMinor, fromMinor, toMinor } from '@loanbook/shared';
import { Card, Empty, Field } from '../components/ui';
import { db, dueNow } from '../db/local';
import { deviceId } from '../sync/session';
import { syncManager } from '../sync/manager';

export function Collect() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const data = useLiveQuery(async () => {
    const loan = await db.loans.get(id);
    const pending = (await db.repayments.where('loanId').equals(id).toArray()).filter((r) => r._pending).reduce((a, r) => a + r.amount, 0);
    return loan ? { loan, due: dueNow(loan, pending), pending } : null;
  }, [id]);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!data) return <Empty>Loan not on this device.</Empty>;
  const { loan, due, pending } = data;

  const submit = async () => {
    let minor: number;
    try { minor = toMinor(amount, loan.currency); } catch { return setError('Invalid amount'); }
    if (minor <= 0) return setError('Amount must be positive');
    if (minor > loan.outstandingTotal - pending) return setError('Amount exceeds the outstanding balance');
    // Receipt numbers are generated on the device so they are unique even offline.
    const receiptNo = `RC-${deviceId().slice(4, 10)}-${Date.now().toString(36).toUpperCase()}`.slice(0, 24);
    const rid = crypto.randomUUID();
    const collectedAt = new Date().toISOString();
    await db.transaction('rw', db.repayments, db.outbox, async () => {
      await db.repayments.put({ id: rid, loanId: loan.id, amount: minor, receiptNo, collectedAt, _pending: 1 });
      await syncManager.enqueue('repayment', 'collect', { id: rid, loanId: loan.id, amount: minor, collectedAt, receiptNo }, { table: 'repayments', id: rid });
    });
    alert(`Receipt ${receiptNo}: ${formatMinor(minor, loan.currency)}`);
    nav('/');
  };

  return (
    <Card title={`Collect · ${loan.clientCode}`}>
      <p className="muted">{loan.loanNo} · outstanding {formatMinor(loan.outstandingTotal - pending, loan.currency)} · {loan.dpd} days past due</p>
      <div className="big-amount">{formatMinor(due, loan.currency)}</div>
      <p className="muted" style={{ textAlign: 'center' }}>due now</p>
      <Field label={`Amount received (${loan.currency})`}>
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={fromMinor(due, loan.currency)} autoFocus />
      </Field>
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <button onClick={() => setAmount(fromMinor(due, loan.currency))} style={{ flex: 1 }}>Full due</button>
        <button className="primary" style={{ flex: 2 }} disabled={!amount} onClick={() => void submit()}>Record & issue receipt</button>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted">Penalties are recalculated on the server for the collection date; the waterfall is penalty → interest → principal, oldest instalment first.</p>
    </Card>
  );
}
