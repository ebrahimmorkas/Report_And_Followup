import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import EntriesPage from './pages/EntriesPage';
import ReadyForReport from './pages/ReadyForReport';
import ChangePassword from './pages/ChangePassword';
import HifzUsSehhat from './pages/HifzUsSehhat';
import Users from './pages/admin/Users';
import Activities from './pages/admin/Activities';
import Masters from './pages/admin/Masters';
import AuditLog from './pages/admin/AuditLog';
import PublicDashboard from './pages/PublicDashboard';
import EntriesBulk from './pages/EntriesBulk';
import Settings from './pages/admin/Settings';
import JcWork from './pages/admin/JcWork';
import { usePortal } from './hooks';

function RequireAuth({ children, adminOnly }) {
  const { user, loading, isAdmin } = useAuth();
  if (loading) return <div className="p-10 text-center text-slate-500">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (adminOnly && !isAdmin) return <Navigate to="/" replace />;
  return children;
}

/** Start page: Report, or Follow-up when the Super Admin has hidden Report for JCs. */
function Home() {
  const { isAdmin } = useAuth();
  const portal = usePortal();
  if (!isAdmin && !portal.loaded) return null;
  return <Navigate to={isAdmin || portal.showReport || !portal.showFollowUp ? '/report' : '/follow-up'} replace />;
}

export default function App() {
  const { user, loading } = useAuth();

  return (
    <Routes>
      {/* Public activity dashboard: no login, opened from the link the Super Admin shares. */}
      <Route path="/dashboard/:token" element={<PublicDashboard />} />
      <Route path="/login" element={!loading && user ? <Navigate to="/" replace /> : <Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="report" element={<EntriesPage kind="report" key="report" />} />
        <Route path="follow-up" element={<EntriesPage kind="followup" key="followup" />} />
        <Route path="follow-up/bulk" element={<EntriesBulk kind="followup" key="followup-bulk" />} />
        <Route path="report/bulk" element={<EntriesBulk kind="report" key="report-bulk" />} />
        <Route path="ready-for-report" element={<ReadyForReport />} />
        <Route path="hifz-us-sehhat" element={<HifzUsSehhat />} />
        <Route path="change-password" element={<ChangePassword />} />
        <Route path="admin/users" element={<RequireAuth adminOnly><Users /></RequireAuth>} />
        <Route path="admin/activities" element={<RequireAuth adminOnly><Activities /></RequireAuth>} />
        <Route path="admin/masters" element={<RequireAuth adminOnly><Masters /></RequireAuth>} />
        <Route path="admin/audit" element={<RequireAuth adminOnly><AuditLog /></RequireAuth>} />
        <Route path="admin/jc-work" element={<RequireAuth adminOnly><JcWork /></RequireAuth>} />
        <Route path="admin/settings" element={<RequireAuth adminOnly><Settings /></RequireAuth>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
