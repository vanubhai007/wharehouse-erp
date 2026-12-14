import { useEffect, useState } from 'react';
import { settingsApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import BrandImageField from '../../components/common/BrandImageField';
import { useAuth } from '../../context/AuthContext';

export default function SettingsPage() {
  const { t } = useAuth();
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function load() {
    setLoading(true);
    settingsApi
      .get()
      .then((res) => setForm(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setSaved(false);
  }

  function setBank(field, value) {
    setForm((f) => ({ ...f, bankDetails: { ...f.bankDetails, [field]: value } }));
    setSaved(false);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await settingsApi.update(form);
      setSaved(true);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error && !form) return <ErrorState message={error} onRetry={load} />;
  if (!form) return null;

  return (
    <div className="page">
      <div className="page-header"><h1>{t('settings.title')}</h1></div>
      <p style={{ color: 'var(--color-text-muted)', maxWidth: 700 }}>
        {t('settings.description')}
      </p>

      {error && <p className="form-error">{error}</p>}
      {saved && <p style={{ color: 'var(--color-success)' }}>{t('settings.saved')}</p>}

      <form onSubmit={handleSubmit} className="card" style={{ maxWidth: 800 }}>
        <h4>{t('settings.companyDetailsTitle')}</h4>
        <div className="form-grid">
          <div className="form-field"><label>{t('settings.companyName')}</label><input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.gstin')}</label><input value={form.companyGstin} onChange={(e) => set('companyGstin', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.phone')}</label><input value={form.companyPhone} onChange={(e) => set('companyPhone', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.email')}</label><input value={form.companyEmail} onChange={(e) => set('companyEmail', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.supportPhone')}</label><input value={form.customerSupportPhone || ''} onChange={(e) => set('customerSupportPhone', e.target.value)} /></div>
        </div>
        <div className="form-field"><label>{t('settings.address')}</label><textarea rows={2} value={form.companyAddress} onChange={(e) => set('companyAddress', e.target.value)} /></div>

        <h4 style={{ marginTop: 20 }}>{t('settings.rentalRulesTitle')}</h4>
        <div className="form-grid">
          {/* Bug fix: min="0" with no step defaults to step=1, so the native
              step grid was {0, 1, 2, ...} - these are decimal-allowed rate
              fields (models/Settings.js has no integer restriction), so a
              value like 2.5 was silently rejected by the browser. step="any"
              is the correct fix, same root cause as the money-field fixes
              elsewhere this session. */}
          <div className="form-field"><label>{t('settings.defaultRatePerSqFt')}</label><input type="number" min="0" step="any" value={form.defaultRatePerSqFtPerMonth} onChange={(e) => set('defaultRatePerSqFtPerMonth', Number(e.target.value))} /></div>
          <div className="form-field">
            <label>{t('settings.daysPerMonthDivisor')}</label>
            <input type="number" min="0" step="any" value={form.rentalDaysPerMonth} onChange={(e) => set('rentalDaysPerMonth', Number(e.target.value))} />
          </div>
        </div>

        <h4 style={{ marginTop: 20 }}>{t('settings.taxCommissionTitle')}</h4>
        <div className="form-grid">
          <div className="form-field"><label>{t('settings.defaultGstPercent')}</label><input type="number" min="0" step="any" value={form.defaultGstPercent} onChange={(e) => set('defaultGstPercent', Number(e.target.value))} /></div>
          <div className="form-field"><label>{t('settings.defaultCommissionPercent')}</label><input type="number" min="0" step="any" value={form.defaultCommissionPercent} onChange={(e) => set('defaultCommissionPercent', Number(e.target.value))} /></div>
          <div className="form-field">
            <label>{t('settings.defaultCommissionType')}</label>
            <select value={form.defaultCommissionType} onChange={(e) => set('defaultCommissionType', e.target.value)}>
              <option value="percent">{t('settings.commissionTypePercent')}</option>
              <option value="fixed">{t('settings.commissionTypeFixed')}</option>
            </select>
          </div>
        </div>

        <h4 style={{ marginTop: 20 }}>{t('settings.numberingPrefixesTitle')}</h4>
        <div className="form-grid">
          <div className="form-field"><label>{t('settings.invoicePrefix')}</label><input value={form.invoicePrefix} onChange={(e) => set('invoicePrefix', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.quotationPrefix')}</label><input value={form.quotationPrefix} onChange={(e) => set('quotationPrefix', e.target.value)} /></div>
          <div className="form-field"><label>{t('settings.dispatchNotePrefix')}</label><input value={form.dispatchNotePrefix} onChange={(e) => set('dispatchNotePrefix', e.target.value)} /></div>
        </div>

        {form.companyName !== undefined && (
          <>
            <h4 style={{ marginTop: 20 }}>{t('settings.branding.title')}</h4>
            <div className="form-grid">
              <div className="form-field"><label>{t('settings.pan')}</label><input value={form.companyPan || ''} onChange={(e) => set('companyPan', e.target.value)} /></div>
            </div>

            <h4 style={{ marginTop: 16, fontSize: 14 }}>{t('settings.branding.bankDetailsTitle')}</h4>
            <div className="form-grid">
              <div className="form-field"><label>{t('settings.branding.accountName')}</label><input value={form.bankDetails?.accountName || ''} onChange={(e) => setBank('accountName', e.target.value)} /></div>
              <div className="form-field"><label>{t('settings.branding.accountNumber')}</label><input value={form.bankDetails?.accountNumber || ''} onChange={(e) => setBank('accountNumber', e.target.value)} /></div>
              <div className="form-field"><label>{t('settings.branding.ifsc')}</label><input value={form.bankDetails?.ifsc || ''} onChange={(e) => setBank('ifsc', e.target.value)} /></div>
              <div className="form-field"><label>{t('settings.branding.bankName')}</label><input value={form.bankDetails?.bankName || ''} onChange={(e) => setBank('bankName', e.target.value)} /></div>
              <div className="form-field"><label>{t('settings.branding.branch')}</label><input value={form.bankDetails?.branch || ''} onChange={(e) => setBank('branch', e.target.value)} /></div>
            </div>

            <div className="form-grid">
              <BrandImageField label={t('settings.branding.logo')} value={form.companyLogoUrl} onChange={(url) => set('companyLogoUrl', url)} />
              <BrandImageField label={t('settings.branding.upiQr')} value={form.upiQrUrl} onChange={(url) => set('upiQrUrl', url)} />
              <BrandImageField label={t('settings.branding.signature')} value={form.authorizedSignatureUrl} onChange={(url) => set('authorizedSignatureUrl', url)} />
            </div>

            <div className="form-field"><label>{t('settings.branding.terms')}</label><textarea rows={3} value={form.invoiceTermsAndConditions || ''} onChange={(e) => set('invoiceTermsAndConditions', e.target.value)} /></div>
            <div className="form-field"><label>{t('settings.branding.footer')}</label><input value={form.invoiceFooterText || ''} onChange={(e) => set('invoiceFooterText', e.target.value)} /></div>
          </>
        )}

        <button type="submit" className="btn btn-primary" style={{ marginTop: 16 }} disabled={saving}>
          {saving ? t('common.saving') : t('settings.saveSettings')}
        </button>
      </form>
    </div>
  );
}
