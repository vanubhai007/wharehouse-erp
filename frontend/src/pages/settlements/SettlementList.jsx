import { useEffect, useMemo, useState } from 'react';
import { settlementApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';
import SettlementForm from './SettlementForm';

const PAGE_SIZE = 15;
const REVERSE_STATUS_KEY = { Pending: 'status.pending', Settled: 'status.settled', 'Partially Settled': 'status.partiallySettled' };
// Phase 5: real money has already moved for either of these two statuses -
// both need the same recovery-case reversal path, bounded by what was
// actually paid out (amountSettled), never the full theoretical ownerPayable.
const PAID_STATUSES = ['Settled', 'Partially Settled'];

export default function SettlementList() {
  const { user, t } = useAuth();
  const canReverse = ['Admin', 'Accounts'].includes(user?.role);
  // Bug fix: POST /settlements and POST /settlements/:id/settle are both
  // Admin/Accounts-only (routes/settlementRoutes.js's canManage) - "New
  // Settlement" and "Mark Settled" were shown to every role with no gate,
  // so e.g. a Sales/Buyer Manager or Warehouse Manager could open either
  // form only to have it 403 on submit. Reuses the exact same role set
  // canReverse already uses for this same backend gate.
  const canManageSettlement = canReverse;

  const [settlements, setSettlements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [settleTarget, setSettleTarget] = useState(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleMode, setSettleMode] = useState('Bank Transfer');
  const [paymentReference, setPaymentReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [settleError, setSettleError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [recoveryAmountDue, setRecoveryAmountDue] = useState('');
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState('');

  function load() {
    setLoading(true);
    settlementApi
      .list()
      .then((res) => setSettlements(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return settlements;
    return settlements.filter((s) =>
      [s.item?.itemId, s.owner?.businessName, s.owner?.name].some((v) => v && v.toLowerCase().includes(q))
    );
  }, [settlements, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

function remainingPayable(s) {
    return Math.round(((s.ownerPayable || 0) - (s.amountSettled || 0)) * 100) / 100;
  }

  function openSettle(s) {
    setSettleTarget(s);
    setSettleAmount(String(remainingPayable(s)));
    setSettleMode('Bank Transfer');
    setPaymentReference('');
    setSettleError('');
  }

  async function handleSettle() {
    setSaving(true);
    setSettleError('');
    try {
      await settlementApi.settle(settleTarget._id, { amount: Number(settleAmount), mode: settleMode, paymentReference });
      setSettleTarget(null);
      setPaymentReference('');
      load();
    } catch (err) {
      setSettleError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function openReverse(s) {
    setReverseTarget(s);
    setReverseReason('');
    setRecoveryAmountDue(PAID_STATUSES.includes(s.status) ? String(s.amountSettled || s.ownerPayable) : '');
    setReverseError('');
  }

  async function handleReverse() {
    const reason = reverseReason.trim();
    if (!reason) {
      setReverseError(t('common.reasonRequired'));
      return;
    }
    const isSettled = PAID_STATUSES.includes(reverseTarget.status);
    if (isSettled && !(Number(recoveryAmountDue) > 0)) {
      setReverseError(t('settlements.list.recoveryAmountRequired'));
      return;
    }
    setReversing(true);
    setReverseError('');
    try {
      const body = isSettled ? { reason, recoveryAmountDue: Number(recoveryAmountDue) } : { reason };
      await settlementApi.reverse(reverseTarget._id, body);
      setReverseTarget(null);
      setReverseReason('');
      setSuccessMessage(
        isSettled
          ? t('settlements.list.reversedSettledMessage')
          : t('settlements.list.reversedMessage')
      );
      load();
    } catch (err) {
      setReverseError(apiErrorMessage(err));
    } finally {
      setReversing(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('settlements.list.title')}</h1>
        {canManageSettlement && (
          <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('settlements.list.new')}</button>
        )}
      </div>

      {successMessage && <p style={{ color: 'var(--color-success)' }}>{successMessage}</p>}

      <div className="toolbar">
        <input placeholder={t('settlements.list.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : filtered.length === 0 ? (
        <EmptyState message={t('settlements.list.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead><tr><th>{t('settlements.list.col.item')}</th><th>{t('settlements.list.col.owner')}</th><th>{t('settlements.list.col.salePrice')}</th><th>{t('settlements.list.col.commission')}</th><th>{t('settlements.list.col.ownerPayable')}</th><th>{t('settlements.list.col.settled')}</th><th>{t('settlements.list.col.remaining')}</th><th>{t('common.status')}</th><th></th></tr></thead>
            <tbody>
              {pageRows.map((s) => (
                <tr key={s._id}>
                  <td>{s.item?.itemId || s.saleProposal}</td>
                  <td>{s.owner?.businessName || s.owner?.name}</td>
                  <td>{formatCurrency(s.salePrice)}</td>
                  <td>{formatCurrency(s.commissionAmount)}</td>
                  <td>{formatCurrency(s.ownerPayable)}</td>
                  <td>{formatCurrency(s.amountSettled || 0)}</td>
                  <td>{formatCurrency(remainingPayable(s))}</td>
                  <td><StatusBadge status={s.status} /></td>
                  <td>
                    {canManageSettlement && ['Pending', 'Partially Settled'].includes(s.status) && (
                      <button className="btn btn-sm btn-primary" onClick={() => openSettle(s)}>{t('settlements.list.markSettled')}</button>
                    )}{' '}
                    {canReverse && ['Pending', 'Settled', 'Partially Settled'].includes(s.status) && (
                      <button className="btn btn-sm btn-danger" onClick={() => openReverse(s)}>{t('settlements.list.reverseAction')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <SettlementForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}

      {settleTarget && (
        <Modal title={t('settlements.list.settleModal.title')} onClose={() => setSettleTarget(null)}>
          {settleError && <p className="form-error">{settleError}</p>}
          <p>{t('settlements.list.settleModal.ownerPayableLabel')} {formatCurrency(settleTarget.ownerPayable)}</p>
          <p>{t('settlements.list.col.remaining')}: <strong>{formatCurrency(remainingPayable(settleTarget))}</strong></p>
          <div className="form-field">
            <label>{t('customers.profile.colAmount')} <span className="required">*</span></label>
            {/* Bug fix: no explicit step defaults to step=1, so the native
                step grid was {0.01, 1.01, 2.01, ...} - this amount is NOT
                whole-Rupee-restricted (settlementController.js's
                recordPayout only requires > 0), so step="any" is the
                correct fix. */}
            <input type="number" min="0.01" step="any" max={remainingPayable(settleTarget)} value={settleAmount} onChange={(e) => setSettleAmount(e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('invoices.allocation.payment')}</label>
            <select value={settleMode} onChange={(e) => setSettleMode(e.target.value)}>
              {['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('settlements.list.settleModal.paymentReference')}</label>
            <input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setSettleTarget(null); setSettleError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleSettle} disabled={saving || !(Number(settleAmount) > 0)}>{saving ? t('common.saving') : t('settlements.list.settleModal.confirm')}</button>
          </div>
        </Modal>
      )}

      {reverseTarget && (
        <Modal
          title={t('settlements.list.reverseModal.title', { status: t(REVERSE_STATUS_KEY[reverseTarget.status] || 'status.pending') })}
          onClose={() => { setReverseTarget(null); setReverseError(''); }}
        >
          {reverseError && <p className="form-error">{reverseError}</p>}
          {reverseTarget.status === 'Pending' ? (
            <p>{t('settlements.list.reverseModal.pendingNote')}</p>
          ) : (
            <p>
              {t('settlements.list.reverseModal.paidNotePrefix', { amount: formatCurrency(reverseTarget.amountSettled || reverseTarget.ownerPayable) })}{' '}
              <strong>{t('settlements.list.reverseModal.recoveryCaseLabel')}</strong>{' '}
              {t('settlements.list.reverseModal.paidNoteSuffix')}
            </p>
          )}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
          </div>
          {PAID_STATUSES.includes(reverseTarget.status) && (
            <div className="form-field">
              <label>{t('settlements.list.reverseModal.recoveryAmountDue')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1, so the native
                  step grid was {0.01, 1.01, 2.01, ...} - recoveryAmountDue
                  is NOT whole-Rupee-restricted (settlementController.js's
                  reverseSettlement only requires > 0), so step="any" is the
                  correct fix. */}
              <input
                type="number"
                min="0.01"
                step="any"
                max={reverseTarget.amountSettled || reverseTarget.ownerPayable}
                value={recoveryAmountDue}
                onChange={(e) => setRecoveryAmountDue(e.target.value)}
              />
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setReverseTarget(null); setReverseError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleReverse} disabled={reversing || !reverseReason.trim()}>
              {reversing ? t('settlements.list.reverseModal.reversing') : t('settlements.list.reverseModal.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
