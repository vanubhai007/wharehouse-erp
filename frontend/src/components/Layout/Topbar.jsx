import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { approvalApi, itemApi, customerApi, buyerApi } from '../../api/endpoints';

// Global quick search: reuses the existing per-module list endpoints (each
// already supports ?search=&limit=) instead of standing up a second,
// competing search system. Debounced; results are grouped by type and
// each one opens that record's own existing detail page.
function useGlobalSearch(term) {
  const [results, setResults] = useState({ items: [], customers: [], buyers: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) {
      setResults({ items: [], customers: [], buyers: [] });
      setError(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      setError(false);
      Promise.all([
        itemApi.list({ search: q, limit: 5 }).catch(() => null),
        customerApi.list({ search: q, limit: 5 }).catch(() => null),
        buyerApi.list({ search: q, limit: 5 }).catch(() => null),
      ])
        .then(([itemsRes, customersRes, buyersRes]) => {
          if (cancelled) return;
          if (!itemsRes && !customersRes && !buyersRes) setError(true);
          setResults({
            items: itemsRes?.data?.data || [],
            customers: customersRes?.data?.data || [],
            buyers: buyersRes?.data?.data || [],
          });
        })
        .finally(() => !cancelled && setLoading(false));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [term]);

  return { results, loading, error };
}

export default function Topbar({ onMenuToggle }) {
  const { user, logout, toggleTheme, language, setLanguage, t } = useAuth();
  const isDark = user?.themePreference === 'dark';
  const navigate = useNavigate();
  // A Sales Agent has no access to the general item/customer/buyer search or
  // the approvals queue (see middleware/auth.js) - both are hidden rather
  // than shown and left to silently fail.
  const isAgent = user?.role === 'Sales Agent';
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const searchBoxRef = useRef(null);
  const { results, loading, error } = useGlobalSearch(search);
  const hasResults = results.items.length + results.customers.length + results.buyers.length > 0;

  useEffect(() => {
    if (isAgent) return;
    approvalApi
      .pending()
      .then((res) => setPendingApprovals(res.data.data))
      .catch(() => {});
  }, [isAgent]);

  useEffect(() => {
    function onClickOutside(e) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target)) setSearchOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    if (search.trim()) {
      navigate(`/inventory?search=${encodeURIComponent(search.trim())}`);
      setSearchOpen(false);
    }
  }

  function goTo(path) {
    setSearchOpen(false);
    setSearch('');
    navigate(path);
  }

  const initials = (user?.name || '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <header className="topbar">
      <button className="menu-toggle" onClick={onMenuToggle} aria-label={t('topbar.toggleMenu')}>
        ☰
      </button>
      <form className="topbar-search" onSubmit={handleSearch} ref={searchBoxRef} style={{ position: 'relative', visibility: isAgent ? 'hidden' : 'visible' }}>
        <input
          placeholder={t('topbar.searchPlaceholder')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          disabled={isAgent}
        />
        {!isAgent && searchOpen && search.trim().length >= 2 && (
          <div className="dropdown search-dropdown" style={{ left: 0, right: 'auto', top: 44, width: '100%', maxHeight: 360, overflowY: 'auto' }}>
            {loading && <div style={{ padding: 14, fontSize: 13, color: 'var(--color-text-muted)' }}>{t('topbar.searching')}</div>}
            {!loading && error && (
              <div style={{ padding: 14, fontSize: 13, color: 'var(--color-danger)' }}>{t('topbar.searchFailed')}</div>
            )}
            {!loading && !error && !hasResults && (
              <div style={{ padding: 14, fontSize: 13, color: 'var(--color-text-muted)' }}>{t('topbar.noResultsFor', { term: search.trim() })}</div>
            )}
            {!loading && !error && results.items.length > 0 && (
              <>
                <div className="search-group-label">{t('topbar.group.inventory')}</div>
                {results.items.map((i) => (
                  <button key={i._id} className="dropdown-item" onClick={() => goTo(`/inventory/${i._id}`)}>
                    <strong>{i.itemId}</strong> - {i.name}
                    {i.owner?.businessName || i.owner?.name ? ` · ${i.owner.businessName || i.owner.name}` : ''}
                  </button>
                ))}
              </>
            )}
            {!loading && !error && results.customers.length > 0 && (
              <>
                <div className="search-group-label">{t('topbar.group.customers')}</div>
                {results.customers.map((c) => (
                  <button key={c._id} className="dropdown-item" onClick={() => goTo(`/customers/${c._id}`)}>
                    <strong>{c.customerId}</strong> - {c.businessName || c.name}
                  </button>
                ))}
              </>
            )}
            {!loading && !error && results.buyers.length > 0 && (
              <>
                <div className="search-group-label">{t('topbar.group.buyers')}</div>
                {results.buyers.map((b) => (
                  <button key={b._id} className="dropdown-item" onClick={() => goTo(`/buyers/${b._id}`)}>
                    <strong>{b.buyerId}</strong> - {b.businessName || b.name}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </form>
      <div className="topbar-right">
        {/* Phase D-6C: language + theme stay in the topbar row on desktop/
            tablet (unchanged); hidden <768px, where the identical controls
            below (same state/handlers) render inside the profile dropdown
            instead, so the feature is moved, never removed. */}
        <div className="topbar-controls-desktop" style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            aria-label={t('topbar.language')}
            title={t('topbar.language')}
            style={{ padding: '6px 8px', borderRadius: 'var(--radius)', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: 12 }}
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
            <option value="gu">ગુજરાતી</option>
          </select>
          <button
            className="topbar-icon-btn"
            onClick={toggleTheme}
            aria-label={isDark ? t('topbar.switchToLight') : t('topbar.switchToDark')}
            title={isDark ? t('topbar.switchToLight') : t('topbar.switchToDark')}
          >
            {isDark ? '☀️' : '🌙'}
          </button>
        </div>
        {!isAgent && (
        <div style={{ position: 'relative' }}>
          <button className="topbar-icon-btn" onClick={() => setNotifOpen((v) => !v)} aria-label={t('topbar.notifications')}>
            🔔
            {pendingApprovals.length > 0 && <span className="notif-dot" />}
          </button>
          {notifOpen && (
            <div className="dropdown" style={{ width: 280 }}>
              <div style={{ padding: '10px 14px', fontWeight: 600, borderBottom: '1px solid var(--color-border)' }}>{t('topbar.notifications')}</div>
              {pendingApprovals.length === 0 ? (
                <div style={{ padding: 14, color: 'var(--color-text-muted)', fontSize: 13 }}>{t('topbar.noPendingApprovals')}</div>
              ) : (
                pendingApprovals.slice(0, 5).map((a) => (
                  <button
                    key={a._id}
                    className="dropdown-item"
                    onClick={() => {
                      setNotifOpen(false);
                      navigate('/approvals');
                    }}
                  >
                    {t('topbar.approvalPending', { proposal: a.saleProposal?.proposalNumber || 'Sale proposal' })}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        )}
        <div style={{ position: 'relative' }}>
          <button className="profile-menu-btn" onClick={() => setProfileOpen((v) => !v)}>
            <span className="avatar">{initials}</span>
            <span style={{ display: 'none' }}>{user?.name}</span>
          </button>
          {profileOpen && (
            <div className="dropdown">
              <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--color-border)' }}>
                <div style={{ fontWeight: 600 }}>{user?.name}</div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{user?.role}</div>
              </div>
              {/* Phase D-6C: same language/theme controls as topbar-controls-desktop
                  above (same state, same handlers) - only visible <768px, where
                  the topbar row's own copies are hidden instead. */}
              <div className="topbar-controls-mobile">
                <div style={{ padding: '8px 14px 4px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>
                  {t('topbar.language')}
                </div>
                <div style={{ padding: '0 14px 10px' }}>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    aria-label={t('topbar.language')}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 'var(--radius)', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: 13 }}
                  >
                    <option value="en">English</option>
                    <option value="hi">हिन्दी</option>
                    <option value="gu">ગુજરાતી</option>
                  </select>
                </div>
                <button className="dropdown-item" onClick={toggleTheme}>
                  {isDark ? '☀️' : '🌙'} {isDark ? t('topbar.switchToLight') : t('topbar.switchToDark')}
                </button>
                <div style={{ borderBottom: '1px solid var(--color-border)', margin: '6px 0' }} />
              </div>
              <button className="dropdown-item" onClick={logout}>
                {t('topbar.logout')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
