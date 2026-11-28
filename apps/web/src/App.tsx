import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Clients } from './pages/Clients';
import { Collect } from './pages/Collect';
import { CollectionSheet } from './pages/CollectionSheet';
import { LoanDetail } from './pages/LoanDetail';
import { Manager } from './pages/Manager';
import { NewLoan } from './pages/NewLoan';
import { Portfolio } from './pages/Portfolio';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';

const NAV: NavItem[] = [
  { to: '/', label: 'Collections' },
  { to: '/clients', label: 'Clients' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/manager', label: 'Approvals' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="LoanBook" nav={NAV}>
      <Routes>
        <Route path="/" element={<CollectionSheet />} />
        <Route path="/collect/:id" element={<Collect />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/clients/:id/apply" element={<NewLoan />} />
        <Route path="/loans/:id" element={<LoanDetail />} />
        <Route path="/portfolio" element={<Portfolio />} />
        <Route path="/manager" element={<Manager />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
