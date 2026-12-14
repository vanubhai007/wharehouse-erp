import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import Sidebar, { FLAT_NAV } from './Sidebar';
import AgentSidebar, { AGENT_FLAT_NAV } from './AgentSidebar';
import Topbar from './Topbar';
import { useAuth } from '../../context/AuthContext';
import './Layout.css';

// Derives breadcrumbs from the current path and the same nav list the
// sidebar uses, so there is one source of truth for page labels instead of
// hand-written breadcrumbs on every page.
function Breadcrumbs({ isAgent }) {
  const { pathname } = useLocation();
  const { t } = useAuth();
  if (pathname === '/' || pathname === '/agent') return null;

  const nav = isAgent ? AGENT_FLAT_NAV : FLAT_NAV;
  const match = nav.filter((item) => item.to !== '/' && pathname.startsWith(item.to)).sort(
    (a, b) => b.to.length - a.to.length
  )[0];
  if (!match) return null;

  const hasDetailSegment = pathname.length > match.to.length;

  return (
    <div className="breadcrumbs">
      <Link to={isAgent ? '/agent' : '/'}>{t('nav.dashboard')}</Link>
      <span className="sep">/</span>
      {hasDetailSegment ? (
        <Link to={match.to}>{t(match.label)}</Link>
      ) : (
        <span className="current">{t(match.label)}</span>
      )}
      {hasDetailSegment && (
        <>
          <span className="sep">/</span>
          <span className="current">{t('nav.breadcrumb.details')}</span>
        </>
      )}
    </div>
  );
}

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user } = useAuth();
  // A Sales Agent gets a wholly separate, restricted sidebar - never the
  // general ERP navigation, not even a filtered version of it.
  const isAgent = user?.role === 'Sales Agent';

  return (
    <div className="app-shell">
      {isAgent ? (
        <AgentSidebar open={sidebarOpen} onNavigate={() => setSidebarOpen(false)} />
      ) : (
        <Sidebar open={sidebarOpen} onNavigate={() => setSidebarOpen(false)} />
      )}
      <div className="main-area">
        <Topbar onMenuToggle={() => setSidebarOpen((v) => !v)} />
        <main>
          <div className="breadcrumb-bar">
            <Breadcrumbs isAgent={isAgent} />
          </div>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
