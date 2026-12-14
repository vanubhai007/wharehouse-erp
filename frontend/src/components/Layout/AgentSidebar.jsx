import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

// Deliberately separate from the main Sidebar, not a filtered version of it -
// a Sales Agent must never see any general ERP navigation (Inventory,
// Customers, Invoices, etc). This is the only nav list a Sales Agent account
// is ever shown. Phase D-5B: `label` is a translation key, same as Sidebar.jsx.
export const AGENT_FLAT_NAV = [
  { to: '/agent', label: 'nav.agent.dashboard', icon: '📊' },
  { to: '/agent/leads', label: 'nav.agent.leads', icon: '🔔' },
  { to: '/agent/owners', label: 'nav.agent.owners', icon: '🏢' },
  { to: '/agent/buyers', label: 'nav.agent.buyers', icon: '🤝' },
  { to: '/agent/sales', label: 'nav.agent.sales', icon: '💼' },
  { to: '/agent/invoices', label: 'nav.agent.invoices', icon: '🧾' },
  { to: '/agent/performance', label: 'nav.agent.performance', icon: '📈' },
  { to: '/agent/commissions', label: 'nav.agent.commissions', icon: '💰' },
  { to: '/agent/recovery', label: 'nav.agent.recovery', icon: '📉' },
  { to: '/agent/profile', label: 'nav.agent.profile', icon: '👤' },
];

export default function AgentSidebar({ open, onNavigate }) {
  const { t } = useAuth();
  return (
    <aside className={`sidebar ${open ? 'open' : ''}`}>
      <div className="sidebar-brand">{t('nav.agentBrand')}</div>
      <nav className="sidebar-nav">
        {AGENT_FLAT_NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/agent'}
            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            onClick={onNavigate}
          >
            <span className="sidebar-icon">{item.icon}</span>
            {t(item.label)}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
