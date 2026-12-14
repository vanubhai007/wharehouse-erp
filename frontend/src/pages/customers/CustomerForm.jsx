import { useEffect, useState } from 'react';
import { customerApi, salesAgentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import FileUpload from '../../components/common/FileUpload';
import { useAuth } from '../../context/AuthContext';

const CUSTOMER_TYPES = ['Individual Owner', 'Business Owner', 'Buyer', 'Vendor'];

export default function CustomerForm({ customer, onClose, onSaved }) {
  const { user, t } = useAuth();
  const [form, setForm] = useState(
    customer
      ? { ...customer, salesAgent: customer.salesAgent?._id || customer.salesAgent || '' }
      : {
          name: '',
          businessName: '',
          customerType: 'Individual Owner',
          phone: '',
          email: '',
          address: '',
          contactPerson: '',
          gstin: '',
          billingDetails: '',
          salesAgent: '',
          agreement: { number: '', startDate: '', endDate: '', ratePerSqFtPerMonth: '' },
          notes: '',
          documents: [],
          photos: [],
        }
  );
  const [agents, setAgents] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Phase F: only an Admin can even fetch the Sales Agent list
  // (GET /api/sales-agents is Admin-only, see salesAgentRoutes.js) - so the
  // picker is naturally only usable by Admins, matching the backend's
  // Admin-only enforcement in customerController.resolveCustomerSalesAgent.
  useEffect(() => {
    if (user?.role === 'Admin') salesAgentApi.list({ limit: 200 }).then((res) => setAgents(res.data.data)).catch(() => {});
  }, [user]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }
  function setAgreement(field, value) {
    setForm((f) => ({ ...f, agreement: { ...f.agreement, [field]: value } }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      if (customer) {
        await customerApi.update(customer._id, form);
      } else {
        await customerApi.create(form);
      }
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={customer ? t('customers.form.editTitle') : t('customers.form.newTitle')} onClose={onClose} size="lg">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="form-field">
            <label>
              {t('customers.form.name')} <span className="required">*</span>
            </label>
            <input required value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.businessName')}</label>
            <input value={form.businessName} onChange={(e) => set('businessName', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.customerType')}</label>
            <select value={form.customerType} onChange={(e) => set('customerType', e.target.value)}>
              {CUSTOMER_TYPES.map((ct) => (
                <option key={ct} value={ct}>
                  {ct}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>
              {t('customers.form.phone')} <span className="required">*</span>
            </label>
            <input required value={form.phone} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.email')}</label>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.gstin')}</label>
            <input value={form.gstin} onChange={(e) => set('gstin', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.contactPerson')}</label>
            <input value={form.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} />
          </div>
          {user?.role === 'Admin' && (
            <div className="form-field">
              <label>{t('customers.form.salesAgent')}</label>
              <select value={form.salesAgent} onChange={(e) => set('salesAgent', e.target.value)}>
                <option value="">{t('customers.form.noSalesAgent')}</option>
                {agents.map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="form-field">
          <label>{t('customers.form.address')}</label>
          <textarea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('customers.form.billingDetails')}</label>
          <textarea rows={2} value={form.billingDetails} onChange={(e) => set('billingDetails', e.target.value)} />
        </div>

        <h4 style={{ marginTop: 16 }}>{t('customers.form.agreement')}</h4>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('customers.form.agreementNumber')}</label>
            <input value={form.agreement?.number || ''} onChange={(e) => setAgreement('number', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('customers.form.rateOverride')}</label>
            {/* Bug fix: no explicit step defaults to step=1, so the native
                step grid was {0, 1, 2, ...} - this rate IS allowed to be
                fractional (confirmed by wholeRupeeValidation.test.js's
                "fractional ratePerSqFtPerMonth... is still accepted" case),
                so step="any" is the correct fix. */}
            <input
              type="number"
              min="0"
              step="any"
              value={form.agreement?.ratePerSqFtPerMonth || ''}
              onChange={(e) => setAgreement('ratePerSqFtPerMonth', e.target.value)}
            />
          </div>
          <div className="form-field">
            <label>{t('customers.form.startDate')}</label>
            <input
              type="date"
              value={form.agreement?.startDate ? form.agreement.startDate.slice(0, 10) : ''}
              onChange={(e) => setAgreement('startDate', e.target.value)}
            />
          </div>
          <div className="form-field">
            <label>{t('customers.form.endDate')}</label>
            <input
              type="date"
              value={form.agreement?.endDate ? form.agreement.endDate.slice(0, 10) : ''}
              onChange={(e) => setAgreement('endDate', e.target.value)}
            />
          </div>
        </div>

        <FileUpload folder="customers" label={t('customers.form.documents')} files={form.documents} onChange={(f) => set('documents', f)} />
        <FileUpload folder="customers" label={t('customers.form.photos')} files={form.photos} onChange={(f) => set('photos', f)} />

        <div className="form-field">
          <label>{t('customers.form.notes')}</label>
          <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
