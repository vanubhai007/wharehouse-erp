import { useEffect, useMemo, useState } from 'react';
import { agentRecoveryApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// Read-only for a Sales Agent - no Add Receipt, Cancel or Write Off here.
// Those remain Admin/Accounts-only actions (see AgentCommissionRecoveryList
// in pages/sales-agents, Phase B), reached through a completely separate
// page. This page only ever calls GET /api/agent-commission-recoveries/mine,
// which is already scoped server-side to the logged-in agent's own cases.
export default function AgentRecoveryList() {
  const { t } = useAuth();
  const [recoveries, setRecoveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const [detailTarget, setDetailTarget] = useState(null);

  function load() {
    setLoading(true);
    setError('');
    agentRecoveryApi
      .mine()
      .then((res) => setRecoveries(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search, statusFilter, dateFrom, dateTo]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = dateFrom ? new Date(dateFrom) : null;
    const to = dateTo ? new Date(dateTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    return recoveries.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      const created = new Date(r.createdAt);
      if (from && created < from) return false;
      if (to && created > to) return false;
      if (q && !r._id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [recoveries, search, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.recovery.title')}</h1>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <input
              placeholder={t('agentPortal.recovery.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 240 }}
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('agentPortal.filters.allStatuses')}</option>
              <option value="Outstanding">{t('status.outstanding')}</option>
              <option value="PartiallyRecovered">{t('status.partiallyRecovered')}</option>
              <option value="FullyRecovered">{t('status.fullyRecovered')}</option>
              <option value="Cancelled">{t('status.cancelled')}</option>
              <option value="WrittenOff">{t('status.writtenOff')}</option>
            </select>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('agentPortal.filters.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('agentPortal.filters.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
          </div>

          {filtered.length === 0 ? (
            <EmptyState message={t('agentPortal.recovery.empty')} />
          ) : (
            <>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('agentPortal.col.caseId')}</th>
                    <th>{t('agentPortal.col.originalCommission')}</th>
                    <th>{t('agentPortal.col.recoveryDue')}</th>
                    <th>{t('agentPortal.col.recovered')}</th>
                    <th>{t('agentPortal.col.remaining')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('agentPortal.col.created')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r._id}>
                      <td title={r._id}>{r._id.slice(-8).toUpperCase()}</td>
                      <td>{formatCurrency(r.agentCommission?.commissionAmount)}</td>
                      <td>{formatCurrency(r.recoveryAmountDue)}</td>
                      <td>{formatCurrency(r.recoveredAmount)}</td>
                      <td>{formatCurrency(r.recoveryAmountDue - r.recoveredAmount)}</td>
                      <td><StatusBadge status={r.status} /></td>
                      <td>{formatDate(r.createdAt)}</td>
                      <td>
                        <button className="btn btn-sm btn-secondary" onClick={() => setDetailTarget(r)}>{t('agentPortal.actions.viewDetails')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={page} totalPages={totalPages} onChange={setPage} />
            </>
          )}
        </>
      )}

      {detailTarget && (
        <Modal title={t('agentPortal.recovery.modalTitle', { id: detailTarget._id.slice(-8).toUpperCase() })} onClose={() => setDetailTarget(null)}>
          <p>
            {t('agentPortal.recovery.originalCommissionLabel')} <strong>{formatCurrency(detailTarget.agentCommission?.commissionAmount)}</strong><br />
            {t('agentPortal.recovery.recoveryAmountDueLabel')} <strong>{formatCurrency(detailTarget.recoveryAmountDue)}</strong><br />
            {t('agentPortal.recovery.recoveredSoFarLabel')} <strong>{formatCurrency(detailTarget.recoveredAmount)}</strong><br />
            {t('agentPortal.recovery.remainingLabel')} <strong>{formatCurrency(detailTarget.recoveryAmountDue - detailTarget.recoveredAmount)}</strong><br />
            {t('agentPortal.labels.statusColon')} <StatusBadge status={detailTarget.status} />
          </p>

          <h4>{t('agentPortal.recovery.receiptHistory')}</h4>
          {!detailTarget.receipts || detailTarget.receipts.length === 0 ? (
            <p>{t('agentPortal.recovery.noReceipts')}</p>
          ) : (
            <table className="data-table">
              <thead><tr><th>{t('agentPortal.col.date')}</th><th>{t('agentPortal.col.amount')}</th><th>{t('agentPortal.col.reference')}</th></tr></thead>
              <tbody>
                {detailTarget.receipts.map((rec) => (
                  <tr key={rec._id}>
                    <td>{formatDate(rec.recordedAt)}</td>
                    <td>{formatCurrency(rec.amount)}</td>
                    <td>{rec.paymentReference || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTarget.status === 'Cancelled' && <p className="form-error">{t('agentPortal.recovery.cancelledReason', { reason: detailTarget.cancelledReason })}</p>}
          {detailTarget.status === 'WrittenOff' && <p className="form-error">{t('agentPortal.recovery.writtenOffReason', { reason: detailTarget.writtenOffReason })}</p>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => setDetailTarget(null)}>{t('common.close')}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
