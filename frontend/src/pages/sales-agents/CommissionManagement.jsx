import { useEffect, useMemo, useState } from 'react';
import { agentCommissionApi, salesAgentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

const REVERSE_STATUS_KEY = { Pending: 'status.pending', Paid: 'status.paid' };

export default function CommissionManagement() {
  const { user, t } = useAuth();
  const canReverse = ['Admin', 'Accounts'].includes(user?.role);

  const [commissions, setCommissions] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const [payTarget, setPayTarget] = useState(null);
  const [paymentReference, setPaymentReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [payError, setPayError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [recoveryAmountDue, setRecoveryAmountDue] = useState('');
  const [reversing, setReversing] = useState(false);
  const [reverseError, setReverseError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    Promise.all([agentCommissionApi.list(), salesAgentApi.list({ limit: 100 })])
      .then(([commRes, agentRes]) => {
        setCommissions(commRes.data.data);
        setAgents(agentRes.data.data);
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search, agentFilter, statusFilter, dateFrom, dateTo]);

  const totals = useMemo(() => {
    const total = commissions.reduce((sum, c) => sum + c.commissionAmount, 0);
    const pending = commissions.filter((c) => c.status === 'Pending').reduce((sum, c) => sum + c.commissionAmount, 0);
    const paid = commissions.filter((c) => c.status === 'Paid').reduce((sum, c) => sum + c.commissionAmount, 0);
    return { total, pending, paid };
  }, [commissions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = dateFrom ? new Date(dateFrom) : null;
    const to = dateTo ? new Date(dateTo) : null;
    if (to) to.setHours(23, 59, 59, 999);
    return commissions.filter((c) => {
      if (agentFilter && c.agent?._id !== agentFilter) return false;
      if (statusFilter && c.status !== statusFilter) return false;
      const created = new Date(c.createdAt);
      if (from && created < from) return false;
      if (to && created > to) return false;
      if (q) {
        const haystack = [
          c.agent?.name,
          c.agent?.agentId,
          c.invoice?.buyerSnapshot?.name,
          c.invoice?.invoiceNumber,
          c.saleProposal?.proposalNumber,
          c.item?.itemId,
          c.item?.name,
        ];
        if (!haystack.some((v) => v && v.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [commissions, search, agentFilter, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function handlePay() {
    setSaving(true);
    setPayError('');
    try {
      await agentCommissionApi.pay(payTarget._id, { paymentReference });
      setPayTarget(null);
      setPaymentReference('');
      load();
    } catch (err) {
      setPayError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function openReverse(c) {
    setReverseTarget(c);
    setReverseReason('');
    setRecoveryAmountDue(c.status === 'Paid' ? String(c.commissionAmount) : '');
    setReverseError('');
  }

  async function handleReverse() {
    const reason = reverseReason.trim();
    if (!reason) {
      setReverseError(t('common.reasonRequired'));
      return;
    }
    const isPaid = reverseTarget.status === 'Paid';
    if (isPaid && !(Number(recoveryAmountDue) > 0)) {
      setReverseError(t('salesAgents.commission.recoveryAmountRequired'));
      return;
    }
    setReversing(true);
    setReverseError('');
    try {
      const body = isPaid ? { reason, recoveryAmountDue: Number(recoveryAmountDue) } : { reason };
      await agentCommissionApi.reverse(reverseTarget._id, body);
      setReverseTarget(null);
      setReverseReason('');
      setSuccessMessage(
        isPaid
          ? t('salesAgents.commission.reversedPaidMessage')
          : t('salesAgents.commission.reversedMessage')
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
        <h1>{t('salesAgents.commission.title')}</h1>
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
              <div className="label">{t('salesAgents.commission.stat.total')}</div>
              <div className="value">{formatCurrency(totals.total)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('salesAgents.commission.stat.pending')}</div>
              <div className="value">{formatCurrency(totals.pending)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('salesAgents.commission.stat.paid')}</div>
              <div className="value">{formatCurrency(totals.paid)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('salesAgents.commission.stat.totalAgents')}</div>
              <div className="value">{agents.length}</div>
            </div>
          </div>

          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <input
              placeholder={t('salesAgents.commission.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 260 }}
            />
            <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
              <option value="">{t('salesAgents.commission.filter.allAgents')}</option>
              {agents.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.agentId})</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('salesAgents.commission.filter.allStatuses')}</option>
              <option value="Pending">{t('status.pending')}</option>
              <option value="Paid">{t('status.paid')}</option>
              <option value="Reversed">{t('status.reversed')}</option>
            </select>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('salesAgents.commission.filter.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('salesAgents.commission.filter.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
          </div>

          {filtered.length === 0 ? (
            <EmptyState message={t('salesAgents.commission.empty')} />
          ) : (
            <>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('salesAgents.commission.col.agent')}</th>
                      <th>{t('salesAgents.commission.col.agentId')}</th>
                      <th>{t('salesAgents.commission.col.buyer')}</th>
                      <th>{t('salesAgents.commission.col.invoiceProposal')}</th>
                      <th>{t('salesAgents.commission.col.goodsValue')}</th>
                      <th>{t('salesAgents.commission.col.commissionPercent')}</th>
                      <th>{t('salesAgents.commission.col.commissionAmount')}</th>
                      <th>{t('common.status')}</th>
                      <th>{t('salesAgents.commission.col.commissionDate')}</th>
                      <th>{t('salesAgents.commission.col.paymentDate')}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((c) => (
                      <tr key={c._id}>
                        <td>{c.agent?.name || '-'}</td>
                        <td>{c.agent?.agentId || '-'}</td>
                        <td>{c.invoice?.buyerSnapshot?.name || '-'}</td>
                        <td>{c.invoice?.invoiceNumber || c.saleProposal?.proposalNumber || '-'}</td>
                        <td>{formatCurrency(c.goodsValue)}</td>
                        <td>{c.commissionPercent}%</td>
                        <td>{formatCurrency(c.commissionAmount)}</td>
                        <td><StatusBadge status={c.status} /></td>
                        <td>{formatDate(c.createdAt)}</td>
                        <td>{formatDate(c.paidAt)}</td>
                        <td>
                          {c.status === 'Pending' && (
                            <button className="btn btn-sm btn-primary" onClick={() => setPayTarget(c)}>{t('salesAgents.commission.markPaid')}</button>
                          )}{' '}
                          {canReverse && ['Pending', 'Paid'].includes(c.status) && (
                            <button className="btn btn-sm btn-danger" onClick={() => openReverse(c)}>{t('salesAgents.commission.reverseAction')}</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-card-list">
                {pageRows.map((c) => (
                  <div className="mobile-card" key={c._id}>
                    <div className="mobile-card-title">
                      <span>{c.agent?.name || '-'} {c.agent?.agentId ? `(${c.agent.agentId})` : ''}</span>
                      <StatusBadge status={c.status} />
                    </div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.buyer')}</span><span className="mobile-card-value">{c.invoice?.buyerSnapshot?.name || '-'}</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.invoiceProposal')}</span><span className="mobile-card-value">{c.invoice?.invoiceNumber || c.saleProposal?.proposalNumber || '-'}</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.goodsValue')}</span><span className="mobile-card-value">{formatCurrency(c.goodsValue)}</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.commissionPercent')}</span><span className="mobile-card-value">{c.commissionPercent}%</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.commissionAmount')}</span><span className="mobile-card-value">{formatCurrency(c.commissionAmount)}</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.commissionDate')}</span><span className="mobile-card-value">{formatDate(c.createdAt)}</span></div>
                    <div className="mobile-card-row"><span className="mobile-card-label">{t('salesAgents.commission.col.paymentDate')}</span><span className="mobile-card-value">{formatDate(c.paidAt)}</span></div>
                    <div className="mobile-card-actions">
                      {c.status === 'Pending' && (
                        <button className="btn btn-sm btn-primary" onClick={() => setPayTarget(c)}>{t('salesAgents.commission.markPaid')}</button>
                      )}
                      {canReverse && ['Pending', 'Paid'].includes(c.status) && (
                        <button className="btn btn-sm btn-danger" onClick={() => openReverse(c)}>{t('salesAgents.commission.reverseAction')}</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <Pagination page={page} totalPages={totalPages} onChange={setPage} />
            </>
          )}
        </>
      )}

      {payTarget && (
        <Modal title={t('salesAgents.commission.payModal.title')} onClose={() => { setPayTarget(null); setPayError(''); }}>
          {payError && <p className="form-error">{payError}</p>}
          <p>
            {t('salesAgents.commission.payModal.agentLabel')} <strong>{payTarget.agent?.name}</strong><br />
            {t('salesAgents.commission.payModal.amountLabel')} <strong>{formatCurrency(payTarget.commissionAmount)}</strong>
          </p>
          <div className="form-field">
            <label>{t('salesAgents.commission.payModal.paymentReference')}</label>
            <input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setPayTarget(null); setPayError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handlePay} disabled={saving}>{saving ? t('common.saving') : t('salesAgents.commission.payModal.confirm')}</button>
          </div>
        </Modal>
      )}

      {reverseTarget && (
        <Modal
          title={t('salesAgents.commission.reverseModal.title', { status: t(REVERSE_STATUS_KEY[reverseTarget.status] || 'status.pending') })}
          onClose={() => { setReverseTarget(null); setReverseError(''); }}
        >
          {reverseError && <p className="form-error">{reverseError}</p>}
          <p>
            {t('salesAgents.commission.payModal.agentLabel')} <strong>{reverseTarget.agent?.name}</strong><br />
            {t('salesAgents.commission.payModal.amountLabel')} <strong>{formatCurrency(reverseTarget.commissionAmount)}</strong>
          </p>
          {reverseTarget.status === 'Pending' ? (
            <p>{t('salesAgents.commission.reverseModal.pendingNote')}</p>
          ) : (
            <p>
              {t('salesAgents.commission.reverseModal.paidNotePrefix')}{' '}
              <strong>{t('salesAgents.commission.reverseModal.recoveryCaseLabel')}</strong>{' '}
              {t('salesAgents.commission.reverseModal.paidNoteSuffix')}
            </p>
          )}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
          </div>
          {reverseTarget.status === 'Paid' && (
            <div className="form-field">
              <label>{t('salesAgents.commission.reverseModal.recoveryAmountDue')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1, so the native
                  step grid was {0.01, 1.01, 2.01, ...} - recoveryAmountDue is
                  NOT whole-Rupee-restricted (agentCommissionController.js
                  only requires > 0), so step="any" is the correct fix. */}
              <input
                type="number"
                min="0.01"
                step="any"
                max={reverseTarget.commissionAmount}
                value={recoveryAmountDue}
                onChange={(e) => setRecoveryAmountDue(e.target.value)}
              />
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setReverseTarget(null); setReverseError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleReverse} disabled={reversing || !reverseReason.trim()}>
              {reversing ? t('salesAgents.commission.reverseModal.reversing') : t('salesAgents.commission.reverseModal.confirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
