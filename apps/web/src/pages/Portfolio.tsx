import { useLiveQuery } from 'dexie-react-hooks';
import { formatMinor, portfolioAtRisk } from '@loanbook/shared';
import { Card, Stat } from '../components/ui';
import { db } from '../db/local';

export function Portfolio() {
  const loans = useLiveQuery(() => db.loans.where('status').equals('ACTIVE').toArray(), [], []);
  const par = (d: number) => portfolioAtRisk(loans, d);
  const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`;
  const buckets = [
    ['Current', (d: number) => d === 0],
    ['1-30', (d: number) => d >= 1 && d <= 30],
    ['31-90', (d: number) => d > 30 && d <= 90],
    ['90+', (d: number) => d > 90],
  ] as const;
  return (
    <>
      <Card title="My portfolio (offline)">
        <div className="grid">
          <Stat label="Active loans" value={loans.length} />
          <Stat label="Outstanding principal" value={formatMinor(par(0).total, 'USD')} />
          <Stat label="PAR 1" value={pct(par(0).bps)} tone={par(0).bps > 1000 ? 'warn' : 'ok'} />
          <Stat label="PAR 30" value={pct(par(30).bps)} tone={par(30).bps > 500 ? 'danger' : 'ok'} />
        </div>
      </Card>
      <Card title="Ageing">
        <table>
          <thead><tr><th>Bucket</th><th className="num">Loans</th><th className="num">Principal</th></tr></thead>
          <tbody>
            {buckets.map(([label, pred]) => {
              const ls = loans.filter((l) => pred(l.dpd));
              return <tr key={label}><td>{label}</td><td className="num">{ls.length}</td><td className="num">{formatMinor(ls.reduce((a, l) => a + l.outstandingPrincipal, 0), 'USD')}</td></tr>;
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
