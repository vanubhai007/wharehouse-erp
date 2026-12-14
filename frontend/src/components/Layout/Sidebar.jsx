import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

// Grouped for sensible navigation (Phase 1 redesign): related modules sit
// together under a small section label instead of one long flat list.
//
// Phase D-2: an item sets EITHER `module` (its visibility is now dynamic -
// driven by the authenticated user's own fetched permission matrix, via
// AuthContext's canView) OR `roles` (static, unchanged - financial pages,
// Admin-only administration pages, and anything else deliberately left
// outside the matrix per the D-2 blueprint). An item never sets both.
// Frontend hiding here is still only a UX convenience - authorizeModule on
// the backend is the actual security boundary regardless of this list.
// Phase D-5B: `label` is now a translation key (resolved via t() at render,
// here and in Layout.jsx's Breadcrumbs, which reuses FLAT_NAV below) rather
// than literal English text - this is the only place either needs to change.
const NAV_GROUPS = [
  {
    label: null,
    items: [{ to: '/', label: 'nav.dashboard', icon: '📊', roles: null }],
  },
  {
    label: 'nav.group.parties',
    items: [
      { to: '/customers', label: 'nav.customers', icon: '🏢', module: 'customers' },
      { to: '/buyers', label: 'nav.buyers', icon: '🤝', module: 'buyers' },
      { to: '/buyer-inquiries', label: 'nav.buyerInquiries', icon: '💬', module: 'buyerEnquiries' },
      { to: '/sales-inquiries', label: 'nav.salesInquiries', icon: '📞', module: 'salesInquiries' },
    ],
  },
  {
    label: 'nav.group.warehouseStock',
    items: [
      { to: '/inventory', label: 'nav.inventory', icon: '📦', module: 'items' },
      { to: '/warehouse', label: 'nav.warehouseMap', icon: '🗺️', module: 'warehouseLocations' },
      { to: '/refurbishment', label: 'nav.refurbishment', icon: '🛠️', module: 'refurbishment' },
    ],
  },
  {
    label: 'nav.group.salesFulfillment',
    items: [
      // Direct Sales phase: the primary new-sale entry point - mirrors
      // the backend's own static role gate on POST /invoices/direct
      // exactly (Admin/Accounts/Sales/Buyer Manager), not the dynamic
      // saleProposals permission module.
      { to: '/sales/direct', label: 'nav.directSale', icon: '🛒', roles: ['Admin', 'Accounts', 'Sales/Buyer Manager'] },
      // Combined Invoice creation UI: mirrors the backend's own static role
      // gate on POST /invoices/combined exactly (same canManage set as
      // Direct Sale above).
      { to: '/sales/combined', label: 'nav.combinedSale', icon: '🧾', roles: ['Admin', 'Accounts', 'Sales/Buyer Manager'] },
      { to: '/sales', label: 'nav.saleProposals', icon: '💼', module: 'saleProposals' },
      { to: '/approvals', label: 'nav.approvals', icon: '✅', roles: ['Admin', 'Owner/Approver', 'Warehouse Manager'] },
      { to: '/invoices', label: 'nav.invoices', icon: '🧾', roles: null },
      { to: '/dispatch', label: 'nav.dispatch', icon: '🚚', module: 'dispatch' },
    ],
  },
  {
    label: 'nav.group.financeInsights',
    items: [
      { to: '/settlements', label: 'nav.settlements', icon: '💰', roles: null },
      { to: '/sales-agents/commissions', label: 'nav.agentCommissions', icon: '💵', roles: ['Admin', 'Accounts'] },
      { to: '/agent-commission-recoveries', label: 'nav.agentCommissionRecovery', icon: '📉', roles: ['Admin', 'Accounts'] },
      { to: '/owner-settlement-recoveries', label: 'nav.ownerSettlementRecovery', icon: '📉', roles: ['Admin', 'Accounts'] },
      { to: '/reports', label: 'nav.reports', icon: '📈', roles: null },
    ],
  },
  {
    label: 'nav.group.administration',
    items: [
      { to: '/users', label: 'nav.userManagement', icon: '👤', roles: ['Admin'] },
      { to: '/sales-agents', label: 'nav.salesAgents', icon: '🧑‍💼', module: 'salesAgents' },
      { to: '/settings', label: 'nav.settings', icon: '⚙️', roles: ['Admin'] },
      { to: '/permissions', label: 'nav.managePermissions', icon: '🔐', roles: ['Admin'] },
    ],
  },
];

// Flat lookup reused by Layout.jsx to build breadcrumbs from the same
// single source of nav labels, instead of a second hardcoded list.
export const FLAT_NAV = NAV_GROUPS.flatMap((g) => g.items);

export default function Sidebar({ open, onNavigate }) {
  const { user, canView, t } = useAuth();

  return (
    <aside className={`sidebar ${open ? 'open' : ''}`}>
      <div className="sidebar-brand">{t('nav.brand')}</div>
      <nav className="sidebar-nav">
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => (item.module ? canView(item.module) : !item.roles || item.roles.includes(user?.role)));
          if (items.length === 0) return null;
          return (
            <div key={group.label || 'top'}>
              {group.label && <div className="sidebar-group-label">{t(group.label)}</div>}
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                  onClick={onNavigate}
                >
                  <span className="sidebar-icon">{item.icon}</span>
                  {t(item.label)}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
