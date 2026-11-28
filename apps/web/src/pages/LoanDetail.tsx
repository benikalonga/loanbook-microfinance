import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useParams } from 'react-router-dom';
import { formatMinor, installmentOutstanding } from '@loanbook/shared';
import { Card, Empty, PendingTag, Stat } from '../components/ui';
import { db, today } from '../db/local';

export function LoanDetail() {
  const { id = '' } = useParams();
  const loan = useLiveQuery(() => db.loans.get(id), [id]);
  const repayments = useLiveQuery(() => db.repayments.where('loanId').equals(id).reverse().sortBy('collectedAt'), [id], []);
  if (!loan) return <Empty>Loan not on this device.</Empty>;
  const fmt = (n: number) => formatMinor(n, loan.currency);
  return (
    <>
      <Card title={`${loan.loanNo ?? 'Application'} · ${loan.clientCode}`} actions={<span className="tag">{loan.status}</span>}>
        <PendingTag pending={loan._pending} />
        <div className="grid">
          <Stat label="Principal" value={fmt(loan.principal)} />
          <Stat label="Outstanding" value={fmt(loan.outstandingTotal)} />
          <Stat label="Days past due" value={loan.dpd} tone={loan.dpd > 30 ? 'danger' : loan.dpd > 0 ? 'warn' : 'ok'} />
        </div>
        {loan.status === 'ACTIVE' && <Link to={`/collect/${loan.id}`}><button className="primary" style={{ marginTop: '0.75rem' }}>Collect repayment</button></Link>}
      </Card>
      {loan.schedule.length > 0 && (
        <Card title="Schedule">
          <table>
            <thead><tr><th>#</th><th>Due</th><th className="num">Principal</th><th className="num">Interest</th><th className="num">Penalty</th><th className="num">Outstanding</th></tr></thead>
            <tbody>
              {loan.schedule.map((s) => {
                const out = installmentOutstanding(s);
                return (
                  <tr key={s.n} style={{ color: out > 0 && s.dueDate < today() ? 'var(--danger)' : undefined }}>
                    <td>{s.n}</td><td>{s.dueDate}</td><td className="num">{fmt(s.principal)}</td><td className="num">{fmt(s.interest)}</td><td className="num">{fmt(s.penaltyDue)}</td><td className="num">{out === 0 ? '✓' : fmt(out)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {repayments.length > 0 && (
        <Card title="Repayments">
          <ul className="list">{repayments.map((r) => <li key={r.id}><span>{r.receiptNo} · {new Date(r.collectedAt).toLocaleString()} <PendingTag pending={r._pending} /></span><strong>{fmt(r.amount)}</strong></li>)}</ul>
        </Card>
      )}
    </>
  );
}
