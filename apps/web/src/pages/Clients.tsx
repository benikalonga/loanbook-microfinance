import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { clientRegisterSchema } from '@loanbook/shared';
import { Card, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { useSession } from '../sync/session';
import { syncManager } from '../sync/manager';

export function Clients() {
  const { scope } = useSession();
  const officer = scope.split(',')[0] ?? '';
  const clients = useLiveQuery(() => db.clients.orderBy('clientCode').toArray(), [], []);
  const loans = useLiveQuery(() => db.loans.toArray(), [], []);
  const [f, setF] = useState({ clientCode: '', groupCode: '', label: '' });
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = clientRegisterSchema.safeParse({ id: crypto.randomUUID(), ...f });
    if (!parsed.success) return setError(parsed.error.issues.map((i) => i.message).join('; '));
    await db.transaction('rw', db.clients, db.outbox, async () => {
      await db.clients.put({ ...parsed.data, officerCode: officer, _pending: 1 });
      await syncManager.enqueue('client', 'register', parsed.data, { table: 'clients', id: parsed.data.id });
    });
    setF({ clientCode: '', groupCode: f.groupCode, label: '' });
    setError(null);
  };

  return (
    <>
      <Card title={`Clients (${clients.length})`}>
        <ul className="list">
          {clients.map((c) => {
            const open = loans.find((l) => l.clientId === c.id && ['APPLIED', 'APPROVED', 'ACTIVE'].includes(l.status));
            return (
              <li key={c.id}>
                <div><strong>{c.clientCode}</strong> <PendingTag pending={c._pending} /><p className="muted">{c.label} · {c.groupCode}</p></div>
                {open ? <Link to={`/loans/${open.id}`}><button>{open.status}</button></Link> : <Link to={`/clients/${c.id}/apply`}><button className="primary" disabled={!!c._pending}>New loan</button></Link>}
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title="Register client">
        <form className="form" onSubmit={submit}>
          <div className="grid">
            <Field label="Client code"><input value={f.clientCode} onChange={(e) => setF({ ...f, clientCode: e.target.value.toUpperCase() })} placeholder="CL-001-0009" required /></Field>
            <Field label="Solidarity group"><input value={f.groupCode} onChange={(e) => setF({ ...f, groupCode: e.target.value.toUpperCase() })} placeholder="GRP_001_A" required /></Field>
            <Field label="Label" hint="Placeholder only - KYC data stays in the core banking system"><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value.toUpperCase() })} placeholder="CLIENT_001_0009" required /></Field>
          </div>
          {error && <p className="error">{error}</p>}
          <button className="primary">Register</button>
        </form>
      </Card>
    </>
  );
}
