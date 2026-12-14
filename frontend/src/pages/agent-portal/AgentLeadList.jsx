import { useEffect, useState } from 'react';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatDate } from '../../utils/format';
import { FOLLOW_UP_OUTCOMES } from '../../utils/constants';
import { useAuth } from '../../context/AuthContext';

// GET /api/agent-portal/leads already returns only this agent's own
// attributed leads (SalesInquiry.salesAgent === this agent) - no
// client-side filtering needed, same convention as AgentOwnerList.
export default function AgentLeadList() {
  const { t } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [target, setTarget] = useState(null);
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .leads()
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  function openOutcomeModal(lead) {
    setTarget(lead);
    setOutcome(lead.followUpOutcome || '');
    setNotes(lead.notes || '');
    setFormError('');
  }

  async function handleSaveOutcome() {
    if (!outcome) {
      setFormError(t('salesInquiries.followUp.outcomeRequired'));
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await agentPortalApi.recordLeadFollowUpOutcome(target._id, { outcome, notes });
      setTarget(null);
      load();
    } catch (err) {
      setFormError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.myLeads')}</h1>
      </div>
      <p style={{ color: 'var(--color-text-muted)', marginTop: -8 }}>{t('agentPortal.leadsHint')}</p>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState message={t('agentPortal.noLeadsYet')} />
      ) : (
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('agentPortal.col.name')}</th>
                <th>{t('agentPortal.col.contact')}</th>
                <th>{t('agentPortal.col.product')}</th>
                <th>{t('agentPortal.col.qty')}</th>
                <th>{t('agentPortal.col.matchedItem')}</th>
                <th>{t('agentPortal.col.matchType')}</th>
                <th>{t('common.status')}</th>
                <th>{t('agentPortal.col.date')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((lead) => (
                <tr key={lead._id}>
                  <td>{lead.contactName}</td>
                  <td>{lead.phone}</td>
                  <td>{lead.productName}</td>
                  <td>{lead.quantity}</td>
                  <td>{lead.matchedItem ? (lead.matchedItem.itemId || lead.matchedItem.sku || lead.matchedItem.name) : '-'}</td>
                  <td>{lead.matchType || '-'}</td>
                  <td><StatusBadge status={lead.status} /></td>
                  <td>{formatDate(lead.createdAt)}</td>
                  <td>
                    <button className="btn btn-sm btn-secondary" onClick={() => openOutcomeModal(lead)}>{t('agentPortal.actions.recordOutcome')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {target && (
        <Modal title={t('agentPortal.actions.recordOutcome')} onClose={() => setTarget(null)}>
          {formError && <p className="form-error">{formError}</p>}
          <div className="form-field">
            <label>{t('salesInquiries.followUp.outcomeLabel')}</label>
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="">{t('salesInquiries.followUp.selectOutcome')}</option>
              {FOLLOW_UP_OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.followUp.notesLabel')}</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button className="btn btn-secondary" onClick={() => setTarget(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleSaveOutcome} disabled={saving}>
              {saving ? t('common.saving') : t('salesInquiries.followUp.save')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
