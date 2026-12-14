import { useEffect, useState } from 'react';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import { ownerRentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

function monthRange(date = new Date()) {
  const from = new Date(date.getFullYear(), date.getMonth(), 1);
  const to = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

// Owner Space Rent Management, Phase 1a. Deliberately independent of the
// Inventory/Expenses/Invoices/Settlements tabs on this same page - nothing
// here reads Item.locationHistory or rentalService's per-item figures.
export default function OwnerRentTab({ ownerId, owner, onOwnerRefreshed }) {
  const { can, t } = useAuth();
  const canCreate = can('ownerRent', 'create');
  const canVoid = can('ownerRent', 'singleDelete');

  const [history, setHistory] = useState([]);
  const [current, setCurrent] = useState(null);
  const [payments, setPayments] = useState([]);
  const [range, setRange] = useState(monthRange());
  const [ledger, setLedger] = useState(null);
  const [error, setError] = useState('');

  const [spaceModal, setSpaceModal] = useState(false);
  const [spaceForm, setSpaceForm] = useState({ occupiedSpaceSqFt: '', ratePerSqFtPerMonth: '', effectiveDate: new Date().toISOString().slice(0, 10), reason: '' });
  const [spaceSaving, setSpaceSaving] = useState(false);
  const [spaceError, setSpaceError] = useState('');

  const [paymentModal, setPaymentModal] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ amount: '', date: new Date().toISOString().slice(0, 10), mode: 'Bank Transfer', referenceNumber: '', notes: '' });
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidSaving, setVoidSaving] = useState(false);
  const [voidError, setVoidError] = useState('');

  function loadAll() {
    ownerRentApi.spaceHistory(ownerId).then((res) => { setHistory(res.data.data.history); setCurrent(res.data.data.current); }).catch((err) => setError(apiErrorMessage(err)));
    ownerRentApi.payments(ownerId).then((res) => setPayments(res.data.data)).catch((err) => setError(apiErrorMessage(err)));
  }

  function loadLedger() {
    ownerRentApi.ledger(ownerId, range).then((res) => setLedger(res.data.data)).catch((err) => setError(apiErrorMessage(err)));
  }

  useEffect(loadAll, [ownerId]);
  useEffect(loadLedger, [ownerId, range.from, range.to]);

  async function submitSpace() {
    setSpaceSaving(true);
    setSpaceError('');
    try {
      await ownerRentApi.createSpaceRecord(ownerId, spaceForm);
      setSpaceModal(false);
      setSpaceForm({ occupiedSpaceSqFt: '', ratePerSqFtPerMonth: '', effectiveDate: new Date().toISOString().slice(0, 10), reason: '' });
      loadAll();
      loadLedger();
      if (onOwnerRefreshed) onOwnerRefreshed();
    } catch (err) {
      setSpaceError(apiErrorMessage(err));
    } finally {
      setSpaceSaving(false);
    }
  }

  async function submitPayment() {
    setPaymentSaving(true);
    setPaymentError('');
    try {
      await ownerRentApi.createPayment(ownerId, paymentForm);
      setPaymentModal(false);
      setPaymentForm({ amount: '', date: new Date().toISOString().slice(0, 10), mode: 'Bank Transfer', referenceNumber: '', notes: '' });
      ownerRentApi.payments(ownerId).then((res) => setPayments(res.data.data));
      loadLedger();
    } catch (err) {
      setPaymentError(apiErrorMessage(err));
    } finally {
      setPaymentSaving(false);
    }
  }

  async function confirmVoid() {
    setVoidSaving(true);
    setVoidError('');
    try {
      await ownerRentApi.voidPayment(ownerId, voidTarget._id, { reason: voidReason });
      setVoidTarget(null);
      setVoidReason('');
      ownerRentApi.payments(ownerId).then((res) => setPayments(res.data.data));
      loadLedger();
    } catch (err) {
      setVoidError(apiErrorMessage(err));
    } finally {
      setVoidSaving(false);
    }
  }

  return (
    <div>
      {error && <p className="form-error">{error}</p>}

      {owner.spaceUpdatePending && (
        <div className="card" style={{ background: 'var(--color-warning-bg, #fff8e1)', marginBottom: 16 }}>
          <strong>{t('customers.ownerRent.pendingBanner')}</strong>
          <p style={{ margin: '4px 0 0' }}>{owner.spaceUpdatePendingReason}</p>
        </div>
      )}

      <div className="stat-cards" style={{ marginBottom: 16 }}>
        <div className="stat-card"><div className="label">{t('customers.ownerRent.currentSpace')}</div><div className="value">{current ? `${current.occupiedSpaceSqFt} sq.ft` : '-'}</div></div>
        <div className="stat-card"><div className="label">{t('customers.ownerRent.currentRate')}</div><div className="value">{current ? formatCurrency(current.ratePerSqFtPerMonth) : '-'}</div></div>
        <div className="stat-card"><div className="label">{t('customers.ownerRent.effectiveSince')}</div><div className="value">{current ? formatDate(current.effectiveDate) : '-'}</div></div>
      </div>

      {canCreate && (
        <button className="btn btn-sm btn-secondary" style={{ marginBottom: 16 }} onClick={() => setSpaceModal(true)}>
          {t('customers.ownerRent.updateSpace')}
        </button>
      )}

      <h4>{t('customers.ownerRent.spaceHistory')}</h4>
      <table className="data-table" style={{ marginBottom: 24 }}>
        <thead><tr><th>{t('customers.ownerRent.colEffectiveDate')}</th><th>{t('customers.ownerRent.currentSpace')}</th><th>{t('customers.ownerRent.currentRate')}</th><th>{t('common.reason')}</th></tr></thead>
        <tbody>
          {history.map((h) => (
            <tr key={h._id}>
              <td>{formatDate(h.effectiveDate)}</td>
              <td>{h.occupiedSpaceSqFt} sq.ft{h.isInitial ? ` (${t('customers.ownerRent.initial')})` : ''}</td>
              <td>{formatCurrency(h.ratePerSqFtPerMonth)}</td>
              <td>{h.reason}</td>
            </tr>
          ))}
          {history.length === 0 && <tr><td colSpan={4}>{t('customers.ownerRent.spaceHistoryEmpty')}</td></tr>}
        </tbody>
      </table>

      <h4>{t('customers.ownerRent.rentLedger')}</h4>
      <div className="form-grid" style={{ marginBottom: 12 }}>
        <div className="form-field">
          <label>{t('customers.ownerRent.from')}</label>
          <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        </div>
        <div className="form-field">
          <label>{t('customers.ownerRent.to')}</label>
          <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </div>
      </div>
      {ledger && (
        <div className="stat-cards" style={{ marginBottom: 16 }}>
          <div className="stat-card"><div className="label">{t('customers.ownerRent.opening')}</div><div className="value">{formatCurrency(ledger.openingBalance)}</div></div>
          <div className="stat-card"><div className="label">{t('customers.ownerRent.accrued')}</div><div className="value">{formatCurrency(ledger.accrued)}</div></div>
          <div className="stat-card"><div className="label">{t('customers.ownerRent.received')}</div><div className="value">{formatCurrency(ledger.received)}</div></div>
          <div className="stat-card"><div className="label">{t('customers.ownerRent.pending')}</div><div className="value">{formatCurrency(ledger.pending)}</div></div>
          <div className="stat-card"><div className="label">{t('customers.ownerRent.closing')}</div><div className="value">{formatCurrency(ledger.closingBalance)}</div></div>
        </div>
      )}

      {canCreate && (
        <button className="btn btn-sm btn-secondary" style={{ marginBottom: 16 }} onClick={() => setPaymentModal(true)}>
          {t('customers.ownerRent.recordPayment')}
        </button>
      )}

      <h4>{t('customers.ownerRent.paymentHistory')}</h4>
      <table className="data-table">
        <thead><tr><th>{t('customers.profile.colDate')}</th><th>{t('customers.profile.colAmount')}</th><th>{t('customers.ownerRent.mode')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p._id}>
              <td>{formatDate(p.date)}</td>
              <td>{formatCurrency(p.amount)}</td>
              <td>{p.mode}</td>
              <td><StatusBadge status={p.status} /></td>
              <td>
                {p.status === 'Active' && canVoid && (
                  <button className="btn btn-sm btn-danger" onClick={() => setVoidTarget(p)}>{t('common.void')}</button>
                )}
              </td>
            </tr>
          ))}
          {payments.length === 0 && <tr><td colSpan={5}>{t('customers.ownerRent.paymentHistoryEmpty')}</td></tr>}
        </tbody>
      </table>

      {spaceModal && (
        <Modal title={t('customers.ownerRent.updateSpace')} onClose={() => setSpaceModal(false)}>
          {spaceError && <p className="form-error">{spaceError}</p>}
          <div className="form-grid">
            <div className="form-field">
              <label>{t('customers.ownerRent.totalOccupiedSpace')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1 - both this
                  field and the rate below allow decimals server-side
                  (ownerRentController.js only checks >= 0), so step="any"
                  is the correct fix for both. */}
              <input type="number" min="0" step="any" value={spaceForm.occupiedSpaceSqFt} onChange={(e) => setSpaceForm({ ...spaceForm, occupiedSpaceSqFt: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('customers.ownerRent.rentRate')} <span className="required">*</span></label>
              <input type="number" min="0" step="any" value={spaceForm.ratePerSqFtPerMonth} onChange={(e) => setSpaceForm({ ...spaceForm, ratePerSqFtPerMonth: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('customers.ownerRent.effectiveDate')} <span className="required">*</span></label>
              <input type="date" value={spaceForm.effectiveDate} onChange={(e) => setSpaceForm({ ...spaceForm, effectiveDate: e.target.value })} />
            </div>
            <div className="form-field" style={{ gridColumn: '1 / -1' }}>
              <label>{t('common.reason')} <span className="required">*</span></label>
              <textarea rows={2} value={spaceForm.reason} onChange={(e) => setSpaceForm({ ...spaceForm, reason: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => setSpaceModal(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={submitSpace} disabled={spaceSaving || !spaceForm.occupiedSpaceSqFt || !spaceForm.ratePerSqFtPerMonth || !spaceForm.reason.trim()}>
              {spaceSaving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </Modal>
      )}

      {paymentModal && (
        <Modal title={t('customers.ownerRent.recordPayment')} onClose={() => setPaymentModal(false)}>
          {paymentError && <p className="form-error">{paymentError}</p>}
          <div className="form-grid">
            <div className="form-field">
              <label>{t('customers.profile.colAmount')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1, so the native
                  step grid was {0.01, 1.01, 2.01, ...} - this amount is NOT
                  whole-Rupee-restricted (ownerRentController.js only
                  requires > 0), so step="any" (not step="1") is the correct
                  fix, letting any positive decimal amount through. */}
              <input type="number" min="0.01" step="any" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('customers.profile.colDate')}</label>
              <input type="date" value={paymentForm.date} onChange={(e) => setPaymentForm({ ...paymentForm, date: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('customers.ownerRent.mode')}</label>
              <select value={paymentForm.mode} onChange={(e) => setPaymentForm({ ...paymentForm, mode: e.target.value })}>
                {['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div className="form-field">
              <label>{t('customers.ownerRent.referenceNumber')}</label>
              <input value={paymentForm.referenceNumber} onChange={(e) => setPaymentForm({ ...paymentForm, referenceNumber: e.target.value })} />
            </div>
            <div className="form-field" style={{ gridColumn: '1 / -1' }}>
              <label>{t('common.notes')}</label>
              <textarea rows={2} value={paymentForm.notes} onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => setPaymentModal(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={submitPayment} disabled={paymentSaving || !paymentForm.amount}>
              {paymentSaving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </Modal>
      )}

      {voidTarget && (
        <Modal title={t('customers.ownerRent.voidPaymentTitle')} onClose={() => { setVoidTarget(null); setVoidReason(''); setVoidError(''); }}>
          {voidError && <p className="form-error">{voidError}</p>}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => { setVoidTarget(null); setVoidReason(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={confirmVoid} disabled={voidSaving || !voidReason.trim()}>
              {voidSaving ? t('common.saving') : t('common.void')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
