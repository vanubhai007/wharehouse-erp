import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import { useAuth } from '../../context/AuthContext';

// Agent ID / phone / email / commission rate come from the already-scoped
// dashboard endpoint (phone+email added there in Phase C-1). Account Role
// comes from the logged-in User record already held by AuthContext - no
// new API call needed for that. Password change reuses the existing
// public forgot-password/reset-password flow exactly as-is; there is no
// separate in-session change-password endpoint in this codebase.
export default function AgentProfile() {
  const { user, t } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    agentPortalApi
      .dashboard()
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.profile.title')}</h1>
      </div>

      <div className="card form-grid" style={{ maxWidth: 480 }}>
        <div><strong>{t('agentPortal.agentId')}</strong> {data.agent.agentId}</div>
        <div><strong>{t('agentPortal.profile.name')}</strong> {data.agent.name}</div>
        <div><strong>{t('agentPortal.profile.email')}</strong> {data.agent.email || '-'}</div>
        <div><strong>{t('agentPortal.profile.phone')}</strong> {data.agent.phone || '-'}</div>
        <div><strong>{t('agentPortal.profile.commissionPercentage')}</strong> {data.agent.commissionPercent}%</div>
        <div><strong>{t('agentPortal.profile.accountRole')}</strong> {user?.role}</div>
      </div>

      <div className="card" style={{ maxWidth: 480, marginTop: 20 }}>
        <h4>{t('agentPortal.profile.password')}</h4>
        <p>{t('agentPortal.profile.passwordHint')}</p>
        <Link to="/forgot-password" className="btn btn-secondary">{t('agentPortal.profile.resetPassword')}</Link>
      </div>
    </div>
  );
}
