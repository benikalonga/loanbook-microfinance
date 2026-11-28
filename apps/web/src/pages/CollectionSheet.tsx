import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { formatMinor } from '@loanbook/shared';
import { Card, Empty, Stat } from '../components/ui';
import { db, dueNow, today } from '../db/local';

export function CollectionSheet() {
  const data = useLiveQuery(async () => {
    const loans = await db.loans.where('status').equals('ACTIVE').toArray();
    const pending = (await db.repayments.toArray()).filter((r) => r._pending);
    const rows = loans
      .map((l) => {
        const collected = pending.filter((p) => p.loanId === l.id).reduce((a, p) => a + p.amount, 0);
        return { loan: l, due: dueNow(l, collected), collected };
      })
      .filter((r) => r.due > 0 || r.collected > 0)
      .sort((a, b) => a.loan.groupCode.localeCompare(b.loan.groupCode) || b.loan.dpd - a.loan.dpd);
    return { rows, totalDue: rows.reduce((a, r) => a + r.due, 0), collected: pending.reduce((a, p) => a + p.amount, 0) };
  }, []);
  const groups = [...new Set(data?.rows.map((r) => r.loan.groupCode))];
  return (
    <>
      <Card title={`Collection sheet · ${today()}`}>
        <div className="grid">
          <Stat label="Still due" value={formatMinor(data?.totalDue ?? 0, 'USD')} tone="warn" />
          <Stat label="Collected (unsynced)" value={formatMinor(data?.collected ?? 0, 'USD')} tone="ok" />
          <Stat label="Loans to visit" value={data?.rows.filter((r) => r.due > 0).length ?? 0} />
        </div>
      </Card>
      {groups.length === 0 && <Card><Empty>Nothing due today. 🎉</Empty></Card>}
      {groups.map((g) => (
        <Card key={g} title={`Group ${g}`}>
          <ul className="list">
            {data!.rows.filter((r) => r.loan.groupCode === g).map(({ loan, due, collected }) => (
              <li key={loan.id}>
                <div>
                  <Link to={`/loans/${loan.id}`}><strong>{loan.clientCode}</strong></Link> · {loan.loanNo}
                  <p className="muted">{loan.dpd > 0 ? <span className="tag tag-danger">{loan.dpd} days late</span> : <span className="tag tag-ok">current</span>} {collected > 0 && `· collected ${formatMinor(collected, loan.currency)}`}</p>
                </div>
                <div className="row">
                  <strong>{formatMinor(due, loan.currency)}</strong>
                  <Link to={`/collect/${loan.id}`}><button className="primary" disabled={due === 0}>Collect</button></Link>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}
