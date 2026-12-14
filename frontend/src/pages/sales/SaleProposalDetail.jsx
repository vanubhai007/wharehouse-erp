import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { saleProposalApi, invoiceApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

export default function SaleProposalDetail() {
  const { can, t } = useAuth();
  const canDeleteProposal = can('saleProposals', 'singleDelete');
  const { id } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = useState(null);
  const [approvals, setApprovals] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [allocations, setAllocations] = useState([]);

  function load() {
    setLoading(true);
    saleProposalApi
      .get(id)
      .then((res) => {
        setProposal(res.data.data.proposal);
        setApprovals(res.data.data.approvals);
        setAllocations(res.data.data.allocations || []);
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleSubmitDraft() {
    setActionError('');
    try {
      await saleProposalApi.submitDraft(id);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleGenerateInvoice() {
    setGenerating(true);
    setActionError('');
    try {
      const res = await invoiceApi.createFromProposal({ saleProposal: id });
      navigate(`/invoices/${res.data.data._id}`);
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setGenerating(false);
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
      await saleProposalApi.deleteProposal(id, { reason });
      navigate('/sales');
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!proposal) return null;
  // Bug fix: an Owner-consolidated multi-item proposal (created via
  // Combined Invoice - one SaleProposal per Owner, covering every Item
  // from that Owner in the sale) has no top-level item/proposedPrice/
  // costSnapshot at all - its real data lives in `items[]` instead. This
  // page previously always read the top-level fields, silently showing a
  // blank Item and ₹0 everywhere for a group proposal instead of its real
  // per-item data.
  const isGroupProposal = Array.isArray(proposal.items) && proposal.items.length > 0;
  const c = proposal.costSnapshot;

  return (
    <div className="page">
      {actionError && <p className="form-error">{actionError}</p>}
      <div className="page-header">
        <div>
          <h1>{proposal.proposalNumber}</h1>
          <StatusBadge status={proposal.status} />
        </div>
        {proposal.status === 'Draft' && (
          <button className="btn btn-primary" onClick={handleSubmitDraft}>{t('saleProposals.submit')}</button>
        )}
        {proposal.status === 'Approved' && (
          <button className="btn btn-primary" onClick={handleGenerateInvoice} disabled={generating}>
            {generating ? t('saleProposals.generating') : t('saleProposals.generateInvoice')}
          </button>
        )}
        {/* Bug fix: a group (multi-item, Combined Invoice) proposal has no
            singular top-level `saleProposal` link on its Invoice - only the
            plural `saleProposals` array - so the ordinary Dispatch form's
            own invoice lookup always failed for one of these with a
            misleading "No active invoice exists" error. These must go
            through Combined Dispatch instead, from the Invoice page. */}
        {proposal.status === 'Converted' && !isGroupProposal && (
          <button className="btn btn-secondary" onClick={() => navigate(`/dispatch?proposal=${id}`)}>{t('saleProposals.createDispatch')}</button>
        )}
        {proposal.status === 'Converted' && isGroupProposal && (
          <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>{t('saleProposals.useCombinedDispatchNote')}</span>
        )}
        {canDeleteProposal && ['Draft', 'Converted'].includes(proposal.status) && (
          <button className="btn btn-danger" onClick={() => setDeleteConfirm(true)}>{t('common.delete')}</button>
        )}
      </div>

      {isGroupProposal ? (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('saleProposals.itemAndBuyer')}</h4>
          <p><strong>{t('saleProposals.ownerLabel')}</strong> {proposal.owner?.businessName || proposal.owner?.name || '-'}</p>
          <p><strong>{t('saleProposals.buyerLabel')}</strong> {proposal.buyer?.businessName || proposal.buyer?.name}</p>
          <table className="data-table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>{t('saleProposals.itemLabel')}</th>
                <th>{t('saleProposals.quantity')}</th>
                <th>{t('saleProposals.proposedPrice')}</th>
                <th>{t('saleProposals.discount')}</th>
                <th>{t('saleProposals.gstPercent')}</th>
                <th>{t('saleProposals.cost.total')}</th>
                <th>{t('saleProposals.cost.margin')}</th>
              </tr>
            </thead>
            <tbody>
              {proposal.items.map((entry, idx) => {
                const netPrice = entry.proposedPrice * (entry.quantity || 1) - (entry.discountAmount || 0);
                const totalCost = entry.costSnapshot?.totalCost || 0;
                const marginAmount = Math.round((netPrice - totalCost) * 100) / 100;
                const marginPercent = netPrice > 0 ? Math.round((marginAmount / netPrice) * 10000) / 100 : 0;
                return (
                  <tr key={entry.item?._id || idx}>
                    <td>{entry.item?.itemId} - {entry.item?.name}</td>
                    <td>{entry.quantity}</td>
                    <td>{formatCurrency(entry.proposedPrice)}</td>
                    <td>{formatCurrency(entry.discountAmount)}</td>
                    <td>{entry.gstPercent}%</td>
                    <td>{formatCurrency(entry.costSnapshot?.totalCost)}</td>
                    <td style={{ color: 'var(--color-success)' }}>{formatCurrency(marginAmount)} ({marginPercent}%)</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="form-grid">
        <div className="card">
          <h4>{t('saleProposals.itemAndBuyer')}</h4>
          <p><strong>{t('saleProposals.itemLabel')}</strong> {proposal.item?.itemId} - {proposal.item?.name}</p>
          <p><strong>{t('saleProposals.buyerLabel')}</strong> {proposal.buyer?.businessName || proposal.buyer?.name}</p>
          {proposal.quantity > 1 && <p><strong>{t('saleProposals.quantity')}</strong> {proposal.quantity}</p>}
          <p><strong>{t('saleProposals.proposedPrice')}</strong> {formatCurrency(proposal.proposedPrice)}{proposal.quantity > 1 ? ` x ${proposal.quantity} = ${formatCurrency(proposal.proposedPrice * proposal.quantity)}` : ''}</p>
          <p><strong>{t('saleProposals.discount')}</strong> {formatCurrency(proposal.discountAmount)}</p>
          <p><strong>{t('saleProposals.gstPercent')}</strong> {proposal.gstPercent}%</p>
        </div>
        <div className="card">
          <h4>{t('saleProposals.costSnapshotTitle')}</h4>
          <table className="data-table">
            <tbody>
              <tr><td>{t('saleProposals.cost.base')}</td><td>{formatCurrency(c.baseCost)}</td></tr>
              <tr><td>{t('saleProposals.cost.rental')}</td><td>{formatCurrency(c.rental)}</td></tr>
              <tr><td>{t('saleProposals.cost.refurbishment')}</td><td>{formatCurrency(c.refurbishment)}</td></tr>
              <tr><td>{t('saleProposals.cost.marketing')}</td><td>{formatCurrency(c.marketing)}</td></tr>
              <tr><td>{t('saleProposals.cost.logistics')}</td><td>{formatCurrency(c.logistics)}</td></tr>
              <tr><td>{t('saleProposals.cost.other')}</td><td>{formatCurrency(c.other)}</td></tr>
              <tr style={{ fontWeight: 700 }}><td>{t('saleProposals.cost.total')}</td><td>{formatCurrency(c.totalCost)}</td></tr>
              <tr style={{ fontWeight: 700, color: 'var(--color-success)' }}>
                <td>{t('saleProposals.cost.margin')}</td><td>{formatCurrency(proposal.marginAmount)} ({proposal.marginPercent}%)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      )}

      {allocations.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('saleProposals.allocations.title')}</h4>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('saleProposals.allocations.col.batchId')}</th>
                <th>{t('saleProposals.allocations.col.quantity')}</th>
                <th>{t('saleProposals.allocations.col.unitCost')}</th>
                <th>{t('saleProposals.allocations.col.totalCost')}</th>
                <th>{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {allocations.map((a) => (
                <tr key={a._id}>
                  <td>{a.batchId}</td>
                  <td>{a.quantity}</td>
                  <td>{formatCurrency(a.unitCost)}</td>
                  <td>{formatCurrency(a.totalCost)}</td>
                  <td style={{ color: a.status === 'Active' ? 'var(--color-success)' : 'var(--color-text-muted)' }}>{a.status === 'Active' ? t('saleProposals.allocations.statusActive') : t('saleProposals.allocations.statusReversed')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('saleProposals.approvalHistory')}</h4>
        {approvals.length === 0 ? <p>{t('saleProposals.notYetSubmitted')}</p> : (
          <table className="data-table">
            <thead><tr><th>{t('saleProposals.col.requested')}</th><th>{t('saleProposals.col.decision')}</th><th>{t('saleProposals.col.decidedBy')}</th><th>{t('saleProposals.col.remarks')}</th></tr></thead>
            <tbody>
              {approvals.map((a) => (
                <tr key={a._id}>
                  <td>{formatDateTime(a.requestedAt)}</td>
                  <td><StatusBadge status={a.decision} /></td>
                  <td>{a.decidedByName || '-'}</td>
                  <td>{a.remarks || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {deleteConfirm && (
        <Modal title={t('saleProposals.deleteConfirmTitle')} onClose={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('saleProposals.deleteConfirmMessage', { number: proposal.proposalNumber })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
