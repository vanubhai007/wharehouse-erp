import { useState } from 'react';
import { apiErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

// Phase H: rendered by ProtectedRoute instead of the app whenever the
// current user has mustChangePassword set - deliberately NOT built on the
// shared Modal component, which always offers a close button and a
// backdrop-dismiss handler. This one must block normal app use entirely
// until the password is actually changed, so it has neither.
export default function ForcedPasswordChangeModal() {
  const { changePassword, t } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 8) {
      setError(t('auth.forcedChange.tooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.forcedChange.mismatch'));
      return;
    }
    setSaving(true);
    try {
      await changePassword({ newPassword });
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-box--md">
        <h3 style={{ marginTop: 0 }}>{t('auth.forcedChange.title')}</h3>
        <p style={{ color: 'var(--color-text-muted)' }}>{t('auth.forcedChange.hint')}</p>
        {error && <p className="form-error">{error}</p>}
        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <label>{t('auth.forcedChange.newPassword')}</label>
            <input type="password" minLength={8} required autoFocus value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('auth.forcedChange.confirmPassword')}</label>
            <input type="password" minLength={8} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('common.saving') : t('auth.forcedChange.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
