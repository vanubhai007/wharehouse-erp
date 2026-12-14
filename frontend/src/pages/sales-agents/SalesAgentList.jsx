import { useEffect, useState } from 'react';
import { salesAgentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';

const emptyForm = { name: '', email: '', password: '', commissionPercent: '' };
const emptyEditForm = { name: '', phone: '', email: '', address: '' };

export default function SalesAgentList() {
  const { user, can, t } = useAuth();
  // Mirrors the backend's own canSetCommission check - only for showing the
  // button; the backend independently re-enforces this regardless.
  const canSetCommission = user?.role === 'Admin' || user?.canManageCommissions === true;
  // Final Change Phase, Change 4: see CustomerList.jsx for the full rationale.
  const isAdmin = user?.role === 'Admin';

  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [commissionTarget, setCommissionTarget] = useState(null);
  const [commissionValue, setCommissionValue] = useState('');
  const [commissionError, setCommissionError] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveMode, setArchiveMode] = useState('archive');
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');

  // Phase Y: Admin-only profile view/edit, password reset and
  // activate/deactivate. canEditProfile mirrors the backend's own dynamic
  // authorizeModule('salesAgents', 'edit') check (via can()) purely for
  // showing/hiding buttons - the backend independently re-enforces this
  // regardless, exactly like canSetCommission above.
  const canEditProfile = can('salesAgents', 'edit');
  const [profileTarget, setProfileTarget] = useState(null);
  const [profileDetail, setProfileDetail] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState(emptyEditForm);
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [forceChange, setForceChange] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [activateTarget, setActivateTarget] = useState(null);
  const [statusActionError, setStatusActionError] = useState('');

  function load() {
    setLoading(true);
    salesAgentApi
      .list({ limit: 100, includeArchived: showArchived ? 'true' : undefined })
      .then((res) => setAgents(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [showArchived]);

  function openArchiveModal(agent, mode) {
    setArchiveTarget(agent);
    setArchiveMode(mode);
    setArchiveReason('');
    setArchiveError('');
  }

  async function confirmArchive() {
    const reason = archiveReason.trim();
    if (!reason) {
      setArchiveError(t('common.reasonRequired'));
      return;
    }
    setArchiving(true);
    setArchiveError('');
    try {
      if (archiveMode === 'archive') await salesAgentApi.archive(archiveTarget._id, { reason });
      else if (archiveMode === 'delete') await salesAgentApi.deleteAgent(archiveTarget._id, { reason });
      else await salesAgentApi.restore(archiveTarget._id, { reason });
      setArchiveTarget(null);
      load();
    } catch (err) {
      setArchiveError(apiErrorMessage(err));
    } finally {
      setArchiving(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      await salesAgentApi.create({ ...form, commissionPercent: Number(form.commissionPercent) });
      setShowForm(false);
      setForm(emptyForm);
      load();
    } catch (err) {
      setFormError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCommissionSave() {
    setCommissionError('');
    try {
      await salesAgentApi.updateCommission(commissionTarget._id, { commissionPercent: Number(commissionValue) });
      setCommissionTarget(null);
      load();
    } catch (err) {
      setCommissionError(apiErrorMessage(err));
    }
  }

  function openProfile(agent) {
    setProfileTarget(agent);
    setProfileDetail(null);
    setProfileError('');
    setProfileLoading(true);
    salesAgentApi
      .get(agent._id)
      .then((res) => setProfileDetail(res.data.data))
      .catch((err) => setProfileError(apiErrorMessage(err)))
      .finally(() => setProfileLoading(false));
  }

  function openEdit(agent) {
    setEditTarget(agent);
    setEditForm({ name: agent.name || '', phone: agent.phone || '', email: agent.email || '', address: agent.address || '' });
    setEditError('');
  }

  async function handleEditSave() {
    setEditError('');
    setEditSaving(true);
    try {
      await salesAgentApi.update(editTarget._id, editForm);
      setEditTarget(null);
      load();
    } catch (err) {
      setEditError(apiErrorMessage(err));
    } finally {
      setEditSaving(false);
    }
  }

  function closeResetModal() {
    setResetTarget(null);
    setNewPassword('');
    setForceChange(false);
    setResetError('');
    setResetSuccess(false);
  }

  async function handleResetPassword() {
    setResetError('');
    try {
      await salesAgentApi.resetPassword(resetTarget._id, { password: newPassword, forceChange });
      setResetSuccess(true);
    } catch (err) {
      setResetError(apiErrorMessage(err));
    }
  }

  async function handleDeactivate() {
    setStatusActionError('');
    try {
      await salesAgentApi.update(deactivateTarget._id, { isActive: false });
      setDeactivateTarget(null);
      load();
    } catch (err) {
      setStatusActionError(apiErrorMessage(err));
    }
  }

  async function handleActivate() {
    setStatusActionError('');
    try {
      await salesAgentApi.update(activateTarget._id, { isActive: true });
      setActivateTarget(null);
      load();
    } catch (err) {
      setStatusActionError(apiErrorMessage(err));
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('salesAgents.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('salesAgents.new')}</button>
      </div>

      <div className="toolbar">
        {isAdmin && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            {t('common.showArchived')}
          </label>
        )}
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : agents.length === 0 ? (
        <EmptyState message={t('salesAgents.empty')} />
      ) : (
        <table className="data-table">
          <thead><tr><th>{t('salesAgents.col.id')}</th><th>{t('salesAgents.col.name')}</th><th>{t('salesAgents.col.email')}</th><th>{t('salesAgents.col.phone')}</th><th>{t('salesAgents.col.commission')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
          <tbody>
            {agents.map((a) => (
              <tr key={a._id}>
                <td>{a.agentId}</td>
                <td>{a.name}</td>
                <td>{a.email}</td>
                <td>{a.phone}</td>
                <td>{a.commissionPercent}%</td>
                <td><StatusBadge status={a.isArchived ? 'Archived' : a.isActive ? 'Active' : 'Inactive'} /></td>
                <td>
                  <button className="btn btn-sm btn-secondary" onClick={() => openProfile(a)}>{t('salesAgents.viewProfile')}</button>{' '}
                  {!a.isArchived && canEditProfile && (
                    <button className="btn btn-sm btn-secondary" onClick={() => openEdit(a)}>{t('salesAgents.editProfile')}</button>
                  )}{' '}
                  {!a.isArchived && user?.role === 'Admin' && (
                    <button className="btn btn-sm btn-secondary" onClick={() => setResetTarget(a)}>{t('users.resetPassword')}</button>
                  )}{' '}
                  {!a.isArchived && canEditProfile && (
                    a.isActive ? (
                      <button className="btn btn-sm btn-danger" onClick={() => { setDeactivateTarget(a); setStatusActionError(''); }}>{t('users.deactivate')}</button>
                    ) : (
                      <button className="btn btn-sm btn-primary" onClick={() => { setActivateTarget(a); setStatusActionError(''); }}>{t('users.activate')}</button>
                    )
                  )}{' '}
                  {!a.isArchived && canSetCommission && (
                    <button className="btn btn-sm btn-secondary" onClick={() => { setCommissionTarget(a); setCommissionValue(String(a.commissionPercent)); }}>
                      {t('salesAgents.setCommission')}
                    </button>
                  )}{' '}
                  {!a.isArchived && can('salesAgents', 'singleDelete') && (
                    <button className="btn btn-sm btn-danger" onClick={() => openArchiveModal(a, 'delete')}>{t('common.delete')}</button>
                  )}
                  {a.isArchived && isAdmin && can('salesAgents', 'restore') && (
                    <button className="btn btn-sm btn-secondary" onClick={() => openArchiveModal(a, 'restore')}>{t('common.restore')}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {showForm && (
        <Modal title={t('salesAgents.form.newTitle')} onClose={() => setShowForm(false)}>
          {formError && <p className="form-error">{formError}</p>}
          <form onSubmit={handleCreate}>
            <div className="form-field">
              <label>{t('salesAgents.form.name')} <span className="required">*</span></label>
              <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="form-field">
              <label>{t('salesAgents.form.email')} <span className="required">*</span></label>
              <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            </div>
            <div className="form-field">
              <label>{t('salesAgents.form.password')} <span className="required">*</span></label>
              <input required type="password" minLength={8} value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
            </div>
            <div className="form-field">
              <label>{t('salesAgents.form.commission')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1, blocking a
                  decimal commission % (e.g. 12.5) even though it's allowed
                  (salesAgentValidators.js only requires 0-100). */}
              <input required type="number" min="0" max="100" step="any" value={form.commissionPercent} onChange={(e) => setForm((f) => ({ ...f, commissionPercent: e.target.value }))} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>{t('common.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('salesAgents.form.createAgent')}</button>
            </div>
          </form>
        </Modal>
      )}

      {commissionTarget && (
        <Modal title={t('salesAgents.setCommissionTitle', { name: commissionTarget.name })} onClose={() => setCommissionTarget(null)}>
          {commissionError && <p className="form-error">{commissionError}</p>}
          <div className="form-field">
            <label>{t('salesAgents.form.commission')}</label>
            {/* Bug fix: same step mismatch as the create-form commission
                field above - step="any" allows a decimal commission %. */}
            <input type="number" min="0" max="100" step="any" value={commissionValue} onChange={(e) => setCommissionValue(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setCommissionTarget(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleCommissionSave}>{t('common.save')}</button>
          </div>
        </Modal>
      )}

      {archiveTarget && (
        <Modal title={archiveMode === 'delete' ? t('salesAgents.deleteTitle') : archiveMode === 'archive' ? t('salesAgents.archiveTitle') : t('salesAgents.restoreTitle')} onClose={() => setArchiveTarget(null)}>
          {archiveError && <p className="form-error">{archiveError}</p>}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setArchiveTarget(null)}>{t('common.cancel')}</button>
            <button className={archiveMode === 'restore' ? 'btn btn-primary' : 'btn btn-danger'} onClick={confirmArchive} disabled={archiving || !archiveReason.trim()}>
              {archiving ? t('common.saving') : archiveMode === 'delete' ? t('common.delete') : archiveMode === 'archive' ? t('common.archive') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}

      {profileTarget && (
        <Modal title={t('salesAgents.profileTitle', { name: profileTarget.name })} onClose={() => setProfileTarget(null)}>
          {profileError && <p className="form-error">{profileError}</p>}
          {profileLoading ? <LoadingState /> : profileDetail && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div>
                <strong>{t('salesAgents.loginIdLabel')}:</strong> {profileDetail.loginId}{' '}
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>({t('salesAgents.permanentBadge')})</span>
              </div>
              <div><strong>{t('salesAgents.form.name')}:</strong> {profileDetail.name}</div>
              <div><strong>{t('salesAgents.form.email')}:</strong> {profileDetail.email}</div>
              <div><strong>{t('salesAgents.form.phone')}:</strong> {profileDetail.phone}</div>
              <div><strong>{t('salesAgents.form.address')}:</strong> {profileDetail.address}</div>
              <div><strong>{t('salesAgents.form.commission')}:</strong> {profileDetail.commissionPercent}%</div>
              <div><strong>{t('common.status')}:</strong> <StatusBadge status={profileDetail.isArchived ? 'Archived' : profileDetail.isActive ? 'Active' : 'Inactive'} /></div>
              <div><strong>{t('salesAgents.mustChangePasswordLabel')}:</strong> {profileDetail.mustChangePassword ? t('common.yes') : t('common.no')}</div>
              <div><strong>{t('salesAgents.lastLoginLabel')}:</strong> {profileDetail.lastLoginAt ? new Date(profileDetail.lastLoginAt).toLocaleString() : t('salesAgents.neverLoggedIn')}</div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button className="btn btn-secondary" onClick={() => setProfileTarget(null)}>{t('common.close')}</button>
          </div>
        </Modal>
      )}

      {editTarget && (
        <Modal title={t('salesAgents.editProfileTitle', { name: editTarget.name })} onClose={() => setEditTarget(null)}>
          {editError && <p className="form-error">{editError}</p>}
          <div className="form-field">
            <label>{t('salesAgents.loginIdLabel')}</label>
            <input value={editTarget.agentId} disabled />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('salesAgents.permanentBadge')}</span>
          </div>
          <div className="form-field">
            <label>{t('salesAgents.form.name')} <span className="required">*</span></label>
            <input required value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="form-field">
            <label>{t('salesAgents.form.phone')}</label>
            <input value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} />
          </div>
          <div className="form-field">
            <label>{t('salesAgents.form.email')}</label>
            <input type="email" value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
          <div className="form-field">
            <label>{t('salesAgents.form.address')}</label>
            <textarea rows={2} value={editForm.address} onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setEditTarget(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleEditSave} disabled={editSaving || !editForm.name.trim()}>
              {editSaving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </Modal>
      )}

      {resetTarget && (
        <Modal title={t('users.resetPasswordTitle', { name: resetTarget.name })} onClose={closeResetModal}>
          {resetError && <p className="form-error">{resetError}</p>}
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

      {deactivateTarget && (
        <ConfirmDialog
          title={t('salesAgents.deactivateTitle')}
          message={statusActionError || t('salesAgents.deactivateMessage', { name: deactivateTarget.name })}
          confirmLabel={t('users.deactivate')}
          danger
          onConfirm={handleDeactivate}
          onCancel={() => { setDeactivateTarget(null); setStatusActionError(''); }}
        />
      )}

      {activateTarget && (
        <ConfirmDialog
          title={t('salesAgents.activateTitle')}
          message={statusActionError || t('salesAgents.activateMessage', { name: activateTarget.name })}
          confirmLabel={t('users.activate')}
          onConfirm={handleActivate}
          onCancel={() => { setActivateTarget(null); setStatusActionError(''); }}
        />
      )}
    </div>
  );
}
