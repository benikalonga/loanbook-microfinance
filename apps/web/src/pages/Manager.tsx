import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor } from '@loanbook/shared';
import { Card, Empty } from '../components/ui';
import { db, today } from '../db/local';
import { useSession } from '../sync/session';
import { syncManager } from '../sync/manager';

export function Manager() {
  const { actorId, roles } = useSession();
  const applied = useLiveQuery(() => db.loans.where('status').equals('APPLIED').toArray(), [], []);
  const approved = useLiveQuery(() => db.loans.where('status').equals('APPROVED').toArray(), [], []);
  if (!roles.split(',').includes('CREDIT_MANAGER')) return <Card><Empty>Requires the CREDIT_MANAGER role.</Empty></Card>;
  const nextMonth = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  return (
    <>
      <Card title="Applications to decide">
        {applied.length === 0 && <Empty>No pending applications.</Empty>}
        <ul className="list">
          {applied.map((l) => (
            <li key={l.id}>
              <div><strong>{l.loanNo ?? 'pending'} · {l.clientCode}</strong><p className="muted">{l.productCode} · {l.purpose} · by {l.appliedBy}</p></div>
              <div className="row">
                <strong>{formatMinor(l.principal, l.currency)}</strong>
                <button className="danger" onClick={() => void syncManager.enqueue('loan', 'decide', { loanId: l.id, decision: 'REJECT' })}>Reject</button>
                <button className="primary" disabled={l.appliedBy === actorId} title={l.appliedBy === actorId ? 'Four-eyes rule' : ''} onClick={() => void syncManager.enqueue('loan', 'decide', { loanId: l.id, decision: 'APPROVE' })}>Approve</button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Ready to disburse">
        {approved.length === 0 && <Empty>Nothing to disburse.</Empty>}
        <ul className="list">
          {approved.map((l) => (
            <li key={l.id}>
              <div><strong>{l.loanNo} · {l.clientCode}</strong><p className="muted">net disbursement {formatMinor(l.principal - l.upfrontFee, l.currency)} (fee {formatMinor(l.upfrontFee, l.currency)})</p></div>
              <button className="primary" onClick={() => void syncManager.enqueue('loan', 'disburse', { loanId: l.id, disbursedOn: today(), firstDueDate: nextMonth })}>Disburse</button>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
