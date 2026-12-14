import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { apiErrorMessage } from '../../api/client';
import './Auth.css';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('staff'); // 'staff' (email) or 'agent' (Agent ID)
  const [form, setForm] = useState({ email: '', agentId: '', password: '' });
  const [error, setError] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setNeedsVerification(false);
    setLoading(true);
    try {
      await login(mode === 'agent' ? { agentId: form.agentId, password: form.password } : { email: form.email, password: form.password });
      navigate('/');
    } catch (err) {
      setError(apiErrorMessage(err));
      // Sent only after a correct password (see the backend login check).
      setNeedsVerification(err?.response?.data?.details?.code === 'EMAIL_NOT_VERIFIED');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <h2>HR Warehouse ERP</h2>
        <p className="auth-subtitle">Sign in to manage assets, warehousing and sales</p>
        {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
        {needsVerification && (
          <p style={{ marginBottom: 12, fontSize: 13 }}>
            <Link to={`/verify-email?email=${encodeURIComponent(form.email.trim().toLowerCase())}`}>Enter your verification code</Link>
          </p>
        )}
        <div className="tabs" style={{ marginBottom: 14 }}>
          <button type="button" className={`btn btn-sm ${mode === 'staff' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('staff')}>
            Staff Login
          </button>
          <button type="button" className={`btn btn-sm ${mode === 'agent' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMode('agent')} style={{ marginLeft: 8 }}>
            Sales Agent Login
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          {mode === 'staff' ? (
            <div className="form-field">
              <label>
                Email <span className="required">*</span>
              </label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="you@hrwarehouse.com"
              />
            </div>
          ) : (
            <div className="form-field">
              <label>
                Agent ID <span className="required">*</span>
              </label>
              <input
                type="text"
                required
                value={form.agentId}
                onChange={(e) => setForm({ ...form, agentId: e.target.value })}
                placeholder="AGT-00001"
              />
            </div>
          )}
          <div className="form-field">
            <label>
              Password <span className="required">*</span>
            </label>
            <input
              type="password"
              required
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="••••••••"
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
        <div className="auth-links">
          <Link to="/forgot-password">Forgot password?</Link>
          {' · '}
          <Link to="/register">Create an account</Link>
          {' · '}
          <Link to="/setup">First time setup</Link>
        </div>
      </div>
    </div>
  );
}
