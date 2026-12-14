import { useEffect, useMemo, useState } from 'react';
import { ownerSettlementRecoveryApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;
const ACTIVE_STATUSES = ['Outstanding', 'PartiallyRecovered'];
const TERMINAL_STATUSES = ['Cancelled', 'WrittenOff', 'FullyRecovered'];

export default function OwnerSettlementRecoveryList() {
  const { user, t } = useAuth();
  const canManage = ['Admin', 'Accounts'].includes(user?.role);
  const canTerminate = user?.role === 'Admin';

  const [recoveries, setRecoveries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const [detailTarget, setDetailTarget] = useState(null);

  const [receiptTarget, setReceiptTarget] = useState(null);
  const [receiptAmount, setReceiptAmount] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [receiptNotes, setReceiptNotes] = useState('');
  const [savingReceipt, setSavingReceipt] = useState(false);
  const [receiptError, setReceiptError] = useState('');

  const [terminateTarget, setTerminateTarget] = useState(null);
  const [terminateAction, setTerminateAction] = useState(null);
  const [terminateReason, setTerminateReason] = useState('');
  const [terminating, setTerminating] = useState(false);
  const [terminateError, setTerminateError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    ownerSettlementRecoveryApi
      .list()
      .then((res) => setRecoveries(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search, statusFilter, dateFrom, dateTo]);

  const totals = useMemo(() => {
    const outstandingAmount = recoveries
      .filter((r) => r.status === 'Outstanding')
      .reduce((sum, r) => sum + (r.recoveryAmountDue - r.recoveredAmount), 0);
    const partiallyRecoveredAmount = recoveries
      .filter((r) => r.status === 'PartiallyRecovered')
      .reduce((sum, r) => sum + r.recoveredAmount, 0);
    const fullyRecoveredAmount = recoveries
      .filter((r) => r.status === 'FullyRecovered')
      .reduce((sum, r) => sum + r.recoveredAmount, 0);
    const cancelledCases = recoveries.filter((r) => r.status === 'Cancelled').length;
    const writtenOffCases = recoveries.filter((r) => r.status === 'WrittenOff').length;
    return {
      total: recoveries.length,
      outstandingAmount,
      partiallyRecoveredAmount,
      fullyRecoveredAmount,
      cancelledCases,
      writtenOffCases,
    };
  }, [recoveries]);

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
      if (q) {
        const haystack = [r.owner?.businessName, r.owner?.name, r.owner?.customerId, r._id];
        if (!haystack.some((v) => v && String(v).toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [recoveries, search, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function openReceipt(r) {
    setReceiptTarget(r);
    setReceiptAmount('');
    setReceiptReference('');
    setReceiptNotes('');
    setReceiptError('');
  }

  async function handleAddReceipt() {
    const amount = Number(receiptAmount);
    const outstanding = Math.round((receiptTarget.recoveryAmountDue - receiptTarget.recoveredAmount) * 100) / 100;
    if (!(amount > 0)) {
      setReceiptError(t('settlements.recovery.positiveAmountRequired'));
      return;
    }
    if (amount > outstanding) {
      setReceiptError(t('settlements.recovery.exceedsOutstanding', { amount: formatCurrency(outstanding) }));
      return;
    }
    setSavingReceipt(true);
    setReceiptError('');
    try {
      await ownerSettlementRecoveryApi.addReceipt(receiptTarget._id, {
        amount,
        paymentReference: receiptReference || undefined,
        notes: receiptNotes || undefined,
      });
      setReceiptTarget(null);
      setDetailTarget(null);
      setSuccessMessage(t('settlements.recovery.receiptRecorded'));
      load();
    } catch (err) {
      setReceiptError(apiErrorMessage(err));
    } finally {
      setSavingReceipt(false);
    }
  }

  function openTerminate(r, action) {
    setTerminateTarget(r);
    setTerminateAction(action);
    setTerminateReason('');
    setTerminateError('');
  }

  async function handleTerminate() {
    const reason = terminateReason.trim();
    if (!reason) {
      setTerminateError(t('common.reasonRequired'));
      return;
    }
    setTerminating(true);
    setTerminateError('');
    try {
      const api = terminateAction === 'cancel' ? ownerSettlementRecoveryApi.cancel : ownerSettlementRecoveryApi.writeOff;
      await api(terminateTarget._id, { reason });
      setTerminateTarget(null);
      setTerminateAction(null);
      setDetailTarget(null);
      setSuccessMessage(terminateAction === 'cancel' ? t('settlements.recovery.caseCancelled') : t('settlements.recovery.caseWrittenOff'));
      load();
    } catch (err) {
      setTerminateError(apiErrorMessage(err));
    } finally {
      setTerminating(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('settlements.recovery.title')}</h1>
      </div>

      {successMessage && <p style={{ color: 'var(--color-success)' }}>{successMessage}</p>}

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="stat-cards">
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.total')}</div>
              <div className="value">{totals.total}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.outstandingAmount')}</div>
              <div className="value">{formatCurrency(totals.outstandingAmount)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.partiallyRecovered')}</div>
              <div className="value">{formatCurrency(totals.partiallyRecoveredAmount)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.fullyRecovered')}</div>
              <div className="value">{formatCurrency(totals.fullyRecoveredAmount)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.cancelledCases')}</div>
              <div className="value">{totals.cancelledCases}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('settlements.recovery.stat.writtenOffCases')}</div>
              <div className="value">{totals.writtenOffCases}</div>
            </div>
          </div>

          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <input
              placeholder={t('settlements.recovery.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 260 }}
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('settlements.recovery.filter.allStatuses')}</option>
              <option value="Outstanding">{t('status.outstanding')}</option>
              <option value="PartiallyRecovered">{t('status.partiallyRecovered')}</option>
              <option value="FullyRecovered">{t('status.fullyRecovered')}</option>
              <option value="Cancelled">{t('status.cancelled')}</option>
              <option value="WrittenOff">{t('status.writtenOff')}</option>
            </select>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('settlements.recovery.filter.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('settlements.recovery.filter.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
          </div>

          {filtered.length === 0 ? (
            <EmptyState message={t('settlements.recovery.empty')} />
          ) : (
            <>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('settlements.recovery.col.caseId')}</th>
                    <th>{t('settlements.recovery.col.owner')}</th>
                    <th>{t('settlements.recovery.col.originalSettlement')}</th>
                    <th>{t('settlements.recovery.col.recoveryDue')}</th>
                    <th>{t('settlements.recovery.col.recovered')}</th>
                    <th>{t('settlements.recovery.col.remaining')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('settlements.recovery.col.created')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r._id}>
                      <td title={r._id}>{r._id.slice(-8).toUpperCase()}</td>
                      <td>{r.owner?.businessName || r.owner?.name || '-'}</td>
                      <td>{formatCurrency(r.settlement?.ownerPayable)}</td>
                      <td>{formatCurrency(r.recoveryAmountDue)}</td>
                      <td>{formatCurrency(r.recoveredAmount)}</td>
                      <td>{formatCurrency(r.recoveryAmountDue - r.recoveredAmount)}</td>
                      <td><StatusBadge status={r.status} /></td>
                      <td>{formatDate(r.createdAt)}</td>
                      <td>
                        <button className="btn btn-sm btn-secondary" onClick={() => setDetailTarget(r)}>{t('settlements.recovery.viewDetails')}</button>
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
        <Modal title={t('settlements.recovery.detailModal.title', { id: detailTarget._id.slice(-8).toUpperCase() })} onClose={() => setDetailTarget(null)}>
          <p>
            {t('settlements.recovery.detailModal.ownerLabel')} <strong>{detailTarget.owner?.businessName || detailTarget.owner?.name}</strong>
            {detailTarget.owner?.customerId ? ` (${detailTarget.owner.customerId})` : ''}<br />
            {t('settlements.recovery.detailModal.relatedSettlementLabel')} <strong>{formatCurrency(detailTarget.settlement?.ownerPayable)}</strong>{' '}
            (<StatusBadge status={detailTarget.settlement?.status} />)
          </p>
          <p>
            {t('settlements.recovery.detailModal.recoveryAmountDueLabel')} <strong>{formatCurrency(detailTarget.recoveryAmountDue)}</strong><br />
            {t('settlements.recovery.detailModal.recoveredSoFarLabel')} <strong>{formatCurrency(detailTarget.recoveredAmount)}</strong><br />
            {t('settlements.recovery.detailModal.remainingLabel')} <strong>{formatCurrency(detailTarget.recoveryAmountDue - detailTarget.recoveredAmount)}</strong><br />
            {t('settlements.recovery.detailModal.statusLabel')} <StatusBadge status={detailTarget.status} />
          </p>
          <p>{t('settlements.recovery.detailModal.reasonOpened')} {detailTarget.reason}</p>

          <h4>{t('settlements.recovery.detailModal.receiptHistory')}</h4>
          {detailTarget.receipts?.length === 0 || !detailTarget.receipts ? (
            <p>{t('settlements.recovery.detailModal.noReceipts')}</p>
          ) : (
            <table className="data-table">
              <thead><tr><th>{t('settlements.recovery.detailModal.receiptCol.date')}</th><th>{t('settlements.recovery.detailModal.receiptCol.amount')}</th><th>{t('settlements.recovery.detailModal.receiptCol.reference')}</th><th>{t('settlements.recovery.detailModal.receiptCol.notes')}</th></tr></thead>
              <tbody>
                {detailTarget.receipts.map((rec) => (
                  <tr key={rec._id}>
                    <td>{formatDate(rec.recordedAt)}</td>
                    <td>{formatCurrency(rec.amount)}</td>
                    <td>{rec.paymentReference || '-'}</td>
                    <td>{rec.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {detailTarget.status === 'Cancelled' && (
            <p className="form-error">{t('settlements.recovery.detailModal.cancelledPrefix')} {detailTarget.cancelledReason}</p>
          )}
          {detailTarget.status === 'WrittenOff' && (
            <p className="form-error">{t('settlements.recovery.detailModal.writtenOffPrefix')} {detailTarget.writtenOffReason}</p>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={() => setDetailTarget(null)}>{t('common.close')}</button>
            {canManage && ACTIVE_STATUSES.includes(detailTarget.status) && (
              <button className="btn btn-primary" onClick={() => openReceipt(detailTarget)}>{t('settlements.recovery.addReceipt')}</button>
            )}
            {canTerminate && !TERMINAL_STATUSES.includes(detailTarget.status) && (
              <>
                <button className="btn btn-danger" onClick={() => openTerminate(detailTarget, 'cancel')}>{t('settlements.recovery.cancelCase')}</button>
                <button className="btn btn-danger" onClick={() => openTerminate(detailTarget, 'writeOff')}>{t('settlements.recovery.writeOff')}</button>
              </>
            )}
          </div>
        </Modal>
      )}

      {receiptTarget && (
        <Modal title={t('settlements.recovery.receiptModal.title')} onClose={() => { setReceiptTarget(null); setReceiptError(''); }}>
          {receiptError && <p className="form-error">{receiptError}</p>}
          <p>
            {t('settlements.recovery.receiptModal.outstandingLabel')} <strong>{formatCurrency(receiptTarget.recoveryAmountDue - receiptTarget.recoveredAmount)}</strong>
          </p>
          <div className="form-field">
            <label>{t('settlements.recovery.receiptModal.amount')} <span className="required">*</span></label>
            {/* Bug fix: no explicit step defaults to step=1, so the native
                step grid was {0.01, 1.01, 2.01, ...} - this amount is NOT
                whole-Rupee-restricted (ownerSettlementRecoveryController.js
                only requires > 0), so step="any" is the correct fix. */}
            <input
              type="number"
              min="0.01"
              step="any"
              max={receiptTarget.recoveryAmountDue - receiptTarget.recoveredAmount}
              value={receiptAmount}
              onChange={(e) => setReceiptAmount(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label>{t('settlements.recovery.receiptModal.paymentReference')}</label>
            <input value={receiptReference} onChange={(e) => setReceiptReference(e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('settlements.recovery.receiptModal.notes')}</label>
            <textarea rows={2} value={receiptNotes} onChange={(e) => setReceiptNotes(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setReceiptTarget(null); setReceiptError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleAddReceipt} disabled={savingReceipt || !receiptAmount}>
              {savingReceipt ? t('common.saving') : t('settlements.recovery.receiptModal.recordReceipt')}
            </button>
          </div>
        </Modal>
      )}

      {terminateTarget && (
        <Modal
          title={terminateAction === 'cancel' ? t('settlements.recovery.terminateModal.cancelTitle') : t('settlements.recovery.terminateModal.writeOffTitle')}
          onClose={() => { setTerminateTarget(null); setTerminateAction(null); setTerminateError(''); }}
        >
          {terminateError && <p className="form-error">{terminateError}</p>}
          <p>
            {terminateAction === 'cancel'
              ? t('settlements.recovery.terminateModal.cancelBody')
              : t('settlements.recovery.terminateModal.writeOffBody')}
          </p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={terminateReason} onChange={(e) => setTerminateReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setTerminateTarget(null); setTerminateAction(null); setTerminateError(''); }}>{t('settlements.recovery.terminateModal.back')}</button>
            <button className="btn btn-danger" onClick={handleTerminate} disabled={terminating || !terminateReason.trim()}>
              {terminating ? t('common.saving') : t('common.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
