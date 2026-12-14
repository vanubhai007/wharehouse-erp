import { useEffect, useState } from 'react';
import { userApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { ALL_ROLES } from '../../utils/constants';
import { useAuth } from '../../context/AuthContext';
import UserForm from './UserForm';

// Public sign-ups need email verification and an Admin's approval (with a
// role chosen here) before they can sign in.
const awaitingDecision = (u) => u.signupSource === 'public' && u.approvalStatus !== 'approved';
function accountStatus(u) {
  if (u.signupSource === 'public' && u.emailVerified === false) return 'Unverified';
  if (u.signupSource === 'public' && u.approvalStatus === 'pending') return 'Pending';
  if (u.signupSource === 'public' && u.approvalStatus === 'rejected') return 'Rejected';
  return u.isActive ? 'Active' : 'Inactive';
}

export default function UserManagement() {
  const { t } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [activateTarget, setActivateTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [forceChange, setForceChange] = useState(false);
  const [approveTarget, setApproveTarget] = useState(null);
  const [approveRole, setApproveRole] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [roleChangeTarget, setRoleChangeTarget] = useState(null); // { user, role }
  const [actionError, setActionError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);

  function load() {
    setLoading(true);
    userApi
      .list({ limit: 100 })
      .then((res) => setUsers(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function handleRoleChange() {
    setActionError('');
    try {
      await userApi.update(roleChangeTarget.user._id, { role: roleChangeTarget.role });
      setRoleChangeTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleDeactivate() {
    setActionError('');
    try {
      await userApi.deactivate(deactivateTarget._id);
      setDeactivateTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleActivate() {
    setActionError('');
    try {
      await userApi.update(activateTarget._id, { isActive: true });
      setActivateTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleApprove() {
    setActionError('');
    try {
      await userApi.approve(approveTarget._id, { role: approveRole });
      setApproveTarget(null);
      setApproveRole('');
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleReject() {
    setActionError('');
    try {
      await userApi.reject(rejectTarget._id);
      setRejectTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleResetPassword() {
    setActionError('');
    try {
      await userApi.resetPassword(resetTarget._id, { password: newPassword, forceChange });
      setResetSuccess(true);
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  function closeResetModal() {
    setResetTarget(null);
    setNewPassword('');
    setForceChange(false);
    setResetSuccess(false);
    setActionError('');
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('users.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('users.newUser')}</button>
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : users.length === 0 ? (
        <EmptyState message={t('users.noUsersFound')} />
      ) : (
        <table className="data-table">
          <thead><tr><th>{t('users.col.name')}</th><th>{t('users.col.email')}</th><th>{t('users.col.role')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u._id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  {awaitingDecision(u) ? (
                    <span style={{ color: 'var(--color-text-muted)' }}>{t('users.chosenOnApproval')}</span>
                  ) : (
                    <select value={u.role} onChange={(e) => setRoleChangeTarget({ user: u, role: e.target.value })}>
                      {ALL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  )}
                </td>
                <td><StatusBadge status={accountStatus(u)} /></td>
                <td>
                  {awaitingDecision(u) && u.emailVerified !== false && (
                    <>
                      <button className="btn btn-sm btn-primary" onClick={() => { setApproveTarget(u); setApproveRole(''); }}>{t('users.approve')}</button>{' '}
                    </>
                  )}
                  {u.signupSource === 'public' && u.approvalStatus === 'pending' && (
                    <>
                      <button className="btn btn-sm btn-danger" onClick={() => setRejectTarget(u)}>{t('users.reject')}</button>{' '}
                    </>
                  )}
                  <button className="btn btn-sm btn-secondary" onClick={() => setResetTarget(u)}>{t('users.resetPassword')}</button>{' '}
                  {u.isActive ? (
                    <button className="btn btn-sm btn-danger" onClick={() => setDeactivateTarget(u)}>{t('users.deactivate')}</button>
                  ) : (
                    !awaitingDecision(u) && <button className="btn btn-sm btn-primary" onClick={() => setActivateTarget(u)}>{t('users.activate')}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {showForm && <UserForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}

      {roleChangeTarget && (
        <ConfirmDialog
          title={t('users.changeRoleTitle')}
          message={
            actionError ||
            t('users.changeRoleMessage', { name: roleChangeTarget.user.name, oldRole: roleChangeTarget.user.role, newRole: roleChangeTarget.role })
          }
          confirmLabel={t('users.changeRoleConfirm')}
          onConfirm={handleRoleChange}
          onCancel={() => { setRoleChangeTarget(null); setActionError(''); }}
        />
      )}

      {deactivateTarget && (
        <ConfirmDialog
          title={t('users.deactivateTitle')}
          message={actionError || t('users.deactivateMessage', { name: deactivateTarget.name })}
          confirmLabel={t('users.deactivate')}
          danger
          onConfirm={handleDeactivate}
          onCancel={() => { setDeactivateTarget(null); setActionError(''); }}
        />
      )}

      {activateTarget && (
        <ConfirmDialog
          title={t('users.activateTitle')}
          message={actionError || t('users.activateMessage', { name: activateTarget.name })}
          confirmLabel={t('users.activate')}
          onConfirm={handleActivate}
          onCancel={() => { setActivateTarget(null); setActionError(''); }}
        />
      )}

      {approveTarget && (
        <Modal title={t('users.approveTitle', { name: approveTarget.name })} onClose={() => { setApproveTarget(null); setActionError(''); }}>
          {actionError && <p className="form-error">{actionError}</p>}
          <p style={{ marginTop: 0, fontSize: 13, color: 'var(--color-text-muted)' }}>
            {t('users.approveNotice', { email: approveTarget.email })}
          </p>
          <div className="form-field">
            <label>{t('users.col.role')}</label>
            <select value={approveRole} onChange={(e) => setApproveRole(e.target.value)}>
              <option value="">{t('users.selectRole')}</option>
              {ALL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setApproveTarget(null); setActionError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleApprove} disabled={!approveRole}>{t('users.approve')}</button>
          </div>
        </Modal>
      )}

      {rejectTarget && (
        <ConfirmDialog
          title={t('users.rejectTitle')}
          message={actionError || t('users.rejectMessage', { name: rejectTarget.name, email: rejectTarget.email })}
          confirmLabel={t('users.reject')}
          danger
          onConfirm={handleReject}
          onCancel={() => { setRejectTarget(null); setActionError(''); }}
        />
      )}

      {resetTarget && (
        <Modal title={t('users.resetPasswordTitle', { name: resetTarget.name })} onClose={closeResetModal}>
          {actionError && <p className="form-error">{actionError}</p>}
          {resetSuccess ? (
            <>
              <p>{t('users.passwordUpdated')}</p>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn btn-primary" onClick={closeResetModal}>{t('common.close')}</button>
              </div>
            </>
          ) : (
            <>
              <div className="form-field">
                <label>{t('users.newPassword')}</label>
                <input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              </div>
              <div className="form-field">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400 }}>
                  <input type="checkbox" checked={forceChange} onChange={(e) => setForceChange(e.target.checked)} />
                  {t('users.forceChangeLabel')}
                </label>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('users.forceChangeHint')}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn btn-secondary" onClick={closeResetModal}>{t('common.cancel')}</button>
                <button className="btn btn-primary" onClick={handleResetPassword} disabled={newPassword.length < 8}>{t('users.updatePassword')}</button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
