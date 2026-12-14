import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { saleProposalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import { formatCurrency } from '../../utils/format';
import SaleProposalForm from './SaleProposalForm';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// Direct Sales phase: a brand-new sale now starts from the Direct Sale
// screen (no Sale Proposal creation, no mandatory Approval) - the "+ New"
// entry point that used to open SaleProposalForm here is removed, same
// convention as the Quotation creation UI removed earlier. Editing an
// already-existing Draft (created before this phase, or by a path that
// still has one) remains fully functional - SaleProposalForm itself is
// unchanged and still used for that.
export default function SaleProposalList() {
  const { can, t } = useAuth();
  // Global Delete Management System: Admin-only by default - see
  // InvoiceList.jsx's own canDeleteInvoice for why this is a Role &
  // Permission module check, not a hardcoded role list.
  const canDeleteProposal = can('saleProposals', 'singleDelete');
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editingDraft, setEditingDraft] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [actionError, setActionError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    saleProposalApi
      .list(status ? { status } : {})
      .then((res) => setProposals(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [status]);
  useEffect(() => setPage(1), [search, status]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return proposals;
    return proposals.filter((p) =>
      [p.proposalNumber, p.item?.itemId, p.item?.name, p.buyer?.businessName, p.buyer?.name].some(
        (v) => v && v.toLowerCase().includes(q)
      )
    );
  }, [proposals, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function handleSubmitForApproval(id) {
    setActionError('');
    try {
      await saleProposalApi.submitForApproval(id);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleSubmitDraft(id) {
    setActionError('');
    try {
      await saleProposalApi.submitDraft(id);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleCancel() {
    try {
      await saleProposalApi.cancel(cancelTarget);
      setCancelTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
      setCancelTarget(null);
    }
  }

  async function handleDelete() {
    const reason = deleteReason.trim();
    if (!reason) {
      setDeleteError(t('common.reasonRequired'));
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await saleProposalApi.deleteProposal(deleteTarget._id, { reason });
      setDeleteTarget(null);
      setDeleteReason('');
      load();
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('saleProposals.title')}</h1>
      </div>

      {actionError && <p className="form-error">{actionError}</p>}

      <div className="toolbar">
        <input placeholder={t('saleProposals.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('saleProposals.allStatuses')}</option>
          <option>Draft</option><option>Submitted</option><option>Approval Pending</option>
          <option>Approved</option><option>Rejected</option><option>Converted</option><option>Cancelled</option>
        </select>
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : filtered.length === 0 ? (
        <EmptyState message={t('saleProposals.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead><tr><th>{t('saleProposals.col.proposalNumber')}</th><th>{t('saleProposals.col.item')}</th><th>{t('saleProposals.col.buyer')}</th><th>{t('saleProposals.col.price')}</th><th>{t('saleProposals.col.margin')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
            <tbody>
              {pageRows.map((p) => (
                <tr key={p._id}>
                  <td><Link to={`/sales/${p._id}`}>{p.proposalNumber}</Link></td>
                  <td>{p.item?.itemId} - {p.item?.name}</td>
                  <td>{p.buyer?.businessName || p.buyer?.name}</td>
                  <td>{formatCurrency(p.proposedPrice)}</td>
                  <td>{formatCurrency(p.marginAmount)} ({p.marginPercent}%)</td>
                  <td><StatusBadge status={p.status} /></td>
                  <td>
                    {p.status === 'Draft' && (
                      <>
                        <button className="btn btn-sm btn-secondary" onClick={() => setEditingDraft(p)}>{t('common.edit')}</button>{' '}
                        <button className="btn btn-sm btn-primary" onClick={() => handleSubmitDraft(p._id)}>{t('saleProposals.submit')}</button>{' '}
                      </>
                    )}
                    {p.status === 'Submitted' && (
                      <button className="btn btn-sm btn-primary" onClick={() => handleSubmitForApproval(p._id)}>{t('saleProposals.submitForApproval')}</button>
                    )}{' '}
                    {!['Converted', 'Cancelled', 'Rejected'].includes(p.status) && (
                      <button className="btn btn-sm btn-danger" onClick={() => setCancelTarget(p._id)}>{t('common.cancel')}</button>
                    )}{' '}
                    {canDeleteProposal && ['Draft', 'Converted'].includes(p.status) && (
                      <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget(p); setDeleteReason(''); setDeleteError(''); }}>{t('common.delete')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      {editingDraft && (
        <SaleProposalForm
          editingProposal={editingDraft}
          onClose={() => setEditingDraft(null)}
          onSaved={() => { setEditingDraft(null); load(); }}
        />
      )}
      {cancelTarget && (
        <ConfirmDialog
          title={t('saleProposals.cancelConfirmTitle')}
          message={t('saleProposals.cancelConfirmMessage')}
          confirmLabel={t('saleProposals.cancelProposal')}
          danger
          onConfirm={handleCancel}
          onCancel={() => setCancelTarget(null)}
        />
      )}
      {deleteTarget && (
        <Modal title={t('saleProposals.deleteConfirmTitle')} onClose={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('saleProposals.deleteConfirmMessage', { number: deleteTarget.proposalNumber })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
