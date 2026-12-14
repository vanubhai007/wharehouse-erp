import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authApi, permissionApi } from '../api/endpoints';
import { translate } from '../i18n';

const AuthContext = createContext(null);

// Phase D-2: the permission matrix is not a field on User (unlike D-1B's
// theme/language preferences), so it can't piggyback on /auth/me's own
// response - it comes from the separate self-service /permissions/mine
// endpoint instead. Sales Agent never reaches that endpoint at all
// (blocked by the existing SALES_AGENT_ALLOWED_BASE_PATHS allowlist before
// it would even matter), so `permissions` simply stays an empty array for
// that role - AgentSidebar.jsx never reads it anyway.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('hrw_user');
    return raw ? JSON.parse(raw) : null;
  });
  const [permissions, setPermissions] = useState([]); // this role's own module grid
  const [loading, setLoading] = useState(true);

  // Phase D-4: applies whichever user is current to <html data-theme="...">.
  // index.html's own inline script already set the right value before this
  // ever runs (avoiding a flash on refresh) - this effect just keeps it in
  // sync across login/logout/toggle and the /auth/me resolution below. No
  // user (logged out, or still on an auth page) always falls back to light.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', user?.themePreference === 'dark' ? 'dark' : 'light');
  }, [user?.themePreference]);

  // Phase D-5B: language is derived the same way theme is (D-4) - a field
  // on the current user, defaulting to 'en' with no identified user (pre-
  // auth pages always render English; the language selector is
  // authenticated-UI-only, same reasoning as D-4's theme toggle).
  const language = user?.languagePreference || 'en';
  const t = useCallback((key, vars) => translate(language, key, vars), [language]);

  const setLanguage = useCallback(
    async (lang) => {
      if (!user) return;
      const previous = user;
      const optimisticUser = { ...user, languagePreference: lang };
      setUser(optimisticUser);
      localStorage.setItem('hrw_user', JSON.stringify(optimisticUser));
      try {
        await authApi.updatePreferences({ language: lang });
      } catch {
        setUser(previous);
        localStorage.setItem('hrw_user', JSON.stringify(previous));
      }
    },
    [user]
  );

  function loadPermissions() {
    permissionApi
      .mine()
      .then((res) => setPermissions(res.data.data))
      .catch(() => setPermissions([]));
  }

  useEffect(() => {
    const token = localStorage.getItem('hrw_token');
    if (!token) {
      setLoading(false);
      return;
    }
    authApi
      .me()
      .then((res) => {
        setUser(res.data.data);
        localStorage.setItem('hrw_user', JSON.stringify(res.data.data));
        if (res.data.data.role !== 'Sales Agent') loadPermissions();
      })
      .catch(() => {
        localStorage.removeItem('hrw_token');
        localStorage.removeItem('hrw_user');
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  // A module's view permission, used by Sidebar.jsx to decide nav
  // visibility. Frontend-only convenience - backend authorizeModule
  // remains the actual security boundary regardless of what this returns.
  const canView = useCallback(
    (moduleName) => permissions.some((m) => m.module === moduleName && m.view),
    [permissions]
  );

  // Phase D-3: same frontend-only convenience as canView, generalized to any
  // action (e.g. 'singleDelete' for Archive, 'restore' for Restore) - used to
  // show/hide the new Archive/Restore controls. Backend authorizeModule
  // remains the actual enforcement regardless of what this returns.
  const can = useCallback(
    (moduleName, action) => permissions.some((m) => m.module === moduleName && m[action]),
    [permissions]
  );

  // Phase D-4: flips light/dark for the current user and persists it via
  // the existing D-1B self-service endpoint. Applied optimistically (the
  // effect above reacts to the state update immediately); reverted if the
  // save fails, so the UI never shows a theme the server didn't accept.
  const toggleTheme = useCallback(async () => {
    if (!user) return;
    const previous = user;
    const next = user.themePreference === 'dark' ? 'light' : 'dark';
    const optimisticUser = { ...user, themePreference: next };
    setUser(optimisticUser);
    localStorage.setItem('hrw_user', JSON.stringify(optimisticUser));
    try {
      await authApi.updatePreferences({ theme: next });
    } catch {
      setUser(previous);
      localStorage.setItem('hrw_user', JSON.stringify(previous));
    }
  }, [user]);

  // credentials is { email, password } for staff/admin, or
  // { agentId, password } for a Sales Agent - exactly what POST /auth/login
  // already accepts as an either/or pair.
  const login = useCallback(async (credentials) => {
    const res = await authApi.login(credentials);
    const { user: u, token } = res.data.data;
    localStorage.setItem('hrw_token', token);
    localStorage.setItem('hrw_user', JSON.stringify(u));
    setUser(u);
    if (u.role !== 'Sales Agent') loadPermissions();
    return u;
  }, []);

  // Phase H: used both for a voluntary change and for completing a forced
  // one - either way the backend returns a fresh token (the old one stops
  // matching pwv the moment the password changes), which must replace the
  // stored one immediately so the app keeps working without a re-login.
  const changePassword = useCallback(async (payload) => {
    const res = await authApi.changePassword(payload);
    const { user: u, token } = res.data.data;
    localStorage.setItem('hrw_token', token);
    localStorage.setItem('hrw_user', JSON.stringify(u));
    setUser(u);
    return u;
  }, []);

  const bootstrapRegister = useCallback(async (payload) => {
    const res = await authApi.register(payload);
    const { user: u, token } = res.data.data;
    localStorage.setItem('hrw_token', token);
    localStorage.setItem('hrw_user', JSON.stringify(u));
    setUser(u);
    loadPermissions(); // bootstrap is always the first Admin
    return u;
  }, []);

  const logout = useCallback(() => {
    authApi.logout().catch(() => {});
    localStorage.removeItem('hrw_token');
    localStorage.removeItem('hrw_user');
    setUser(null);
    setPermissions([]);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, bootstrapRegister, changePassword, permissions, canView, can, refreshPermissions: loadPermissions, toggleTheme, language, setLanguage, t }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
