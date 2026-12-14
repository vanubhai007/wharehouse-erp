import { useEffect, useState } from 'react';
import { saleProposalApi, settlementApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';

export default function SettlementForm({ onClose, onSaved }) {
  const { t } = useAuth();
  const [proposals, setProposals] = useState([]);
  const [saleProposal, setSaleProposal] = useState('');
  const [commissionType, setCommissionType] = useState('percent');
  const [commissionRate, setCommissionRate] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    saleProposalApi.list({ status: 'Converted' }).then((res) => setProposals(res.data.data));
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = { saleProposal };
      if (commissionRate) {
        payload.commissionType = commissionType;
        payload.commissionRate = Number(commissionRate);
      }
      await settlementApi.create(payload);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('settlements.form.title')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label>{t('settlements.form.saleProposal')} <span className="required">*</span></label>
          <select required value={saleProposal} onChange={(e) => setSaleProposal(e.target.value)}>
            <option value="">{t('settlements.form.selectOption')}</option>
            {proposals.map((p) => <option key={p._id} value={p._id}>{p.proposalNumber} - {p.item?.itemId}</option>)}
          </select>
        </div>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
          {t('settlements.form.commissionHint')}
        </p>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('settlements.form.commissionType')}</label>
            <select value={commissionType} onChange={(e) => setCommissionType(e.target.value)}>
              <option value="percent">{t('settlements.form.percentOfSalePrice')}</option>
              <option value="fixed">{t('settlements.form.fixedAmount')}</option>
            </select>
          </div>
          <div className="form-field">
            <label>{t('settlements.form.commissionRateOverride')}</label>
            {/* Bug fix: no explicit step defaults to step=1, blocking a
                decimal commission rate (e.g. 12.5% or a non-whole fixed
                amount) - settlementController.js's createSettlement applies
                no whole-number restriction either way. */}
            <input type="number" min="0" step="any" value={commissionRate} onChange={(e) => setCommissionRate(e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('settlements.form.creating') : t('settlements.form.createSettlement')}</button>
        </div>
      </form>
    </Modal>
  );
}
