import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout/Layout';
import { ProtectedRoute, RoleRoute } from './components/common/ProtectedRoute';
import { useAuth } from './context/AuthContext';

import Login from './pages/auth/Login';
import Setup from './pages/auth/Setup';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import Register from './pages/auth/Register';
import VerifyEmail from './pages/auth/VerifyEmail';

import Dashboard from './pages/Dashboard';

import CustomerList from './pages/customers/CustomerList';
import CustomerProfile from './pages/customers/CustomerProfile';

import BuyerList from './pages/buyers/BuyerList';
import BuyerProfile from './pages/buyers/BuyerProfile';

import ItemList from './pages/inventory/ItemList';
import ItemDetail from './pages/inventory/ItemDetail';

import WarehouseMap from './pages/warehouse/WarehouseMap';
import RentalReport from './pages/warehouse/RentalReport';

import RefurbishmentList from './pages/refurbishment/RefurbishmentList';

import SaleProposalList from './pages/sales/SaleProposalList';
import SaleProposalDetail from './pages/sales/SaleProposalDetail';
import DirectSaleForm from './pages/sales/DirectSaleForm';
import CombinedSaleForm from './pages/sales/CombinedSaleForm';

import SalesInquiryList from './pages/sales-inquiries/SalesInquiryList';
import SalesInquiryDetail from './pages/sales-inquiries/SalesInquiryDetail';

import BuyerInquiryList from './pages/buyers/BuyerInquiryList';
import BuyerInquiryDetail from './pages/buyers/BuyerInquiryDetail';

import ApprovalList from './pages/approvals/ApprovalList';

import InvoiceList from './pages/invoices/InvoiceList';
import InvoiceView from './pages/invoices/InvoiceView';

import DispatchList from './pages/dispatch/DispatchList';
import DispatchDetail from './pages/dispatch/DispatchDetail';

import SettlementList from './pages/settlements/SettlementList';

import ReportsHub from './pages/reports/ReportsHub';

import UserManagement from './pages/users/UserManagement';
import SettingsPage from './pages/settings/SettingsPage';
import ManagePermissions from './pages/settings/ManagePermissions';

import SalesAgentList from './pages/sales-agents/SalesAgentList';
import CommissionManagement from './pages/sales-agents/CommissionManagement';
import AgentCommissionRecoveryList from './pages/sales-agents/AgentCommissionRecoveryList';
import OwnerSettlementRecoveryList from './pages/settlements/OwnerSettlementRecoveryList';
import AgentDashboard from './pages/agent-portal/AgentDashboard';
import AgentCommissionHistory from './pages/agent-portal/AgentCommissionHistory';
import AgentRecoveryList from './pages/agent-portal/AgentRecoveryList';
import AgentProfile from './pages/agent-portal/AgentProfile';
import AgentOwnerList from './pages/agent-portal/AgentOwnerList';
import AgentLeadList from './pages/agent-portal/AgentLeadList';
import AgentOwnerDetail from './pages/agent-portal/AgentOwnerDetail';
import AgentBuyerList from './pages/agent-portal/AgentBuyerList';
import AgentBuyerDetail from './pages/agent-portal/AgentBuyerDetail';
import AgentSalesList from './pages/agent-portal/AgentSalesList';
import AgentInvoiceList from './pages/agent-portal/AgentInvoiceList';
import AgentInvoiceDetail from './pages/agent-portal/AgentInvoiceDetail';
import AgentPerformance from './pages/agent-portal/AgentPerformance';

import NotFound from './pages/NotFound';

// A Sales Agent's "home" is the Agent Portal dashboard, not the general ERP
// Dashboard - which it has no access to anyway (see middleware/auth.js).
function Home() {
  const { user } = useAuth();
  if (user?.role === 'Sales Agent') return <Navigate to="/agent" replace />;
  return <Dashboard />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/setup" element={<Setup />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password/:token" element={<ResetPassword />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email" element={<VerifyEmail />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />

          <Route element={<RoleRoute roles={['Sales Agent']} />}>
            <Route path="/agent" element={<AgentDashboard />} />
            <Route path="/agent/leads" element={<AgentLeadList />} />
            <Route path="/agent/owners" element={<AgentOwnerList />} />
            <Route path="/agent/owners/:ownerId" element={<AgentOwnerDetail />} />
            <Route path="/agent/buyers" element={<AgentBuyerList />} />
            <Route path="/agent/buyers/:buyerId" element={<AgentBuyerDetail />} />
            <Route path="/agent/sales" element={<AgentSalesList />} />
            <Route path="/agent/invoices" element={<AgentInvoiceList />} />
            <Route path="/agent/invoices/:id" element={<AgentInvoiceDetail />} />
            <Route path="/agent/performance" element={<AgentPerformance />} />
            <Route path="/agent/commissions" element={<AgentCommissionHistory />} />
            <Route path="/agent/recovery" element={<AgentRecoveryList />} />
            <Route path="/agent/profile" element={<AgentProfile />} />
          </Route>

          <Route path="/customers" element={<CustomerList />} />
          <Route path="/customers/:id" element={<CustomerProfile />} />

          <Route path="/buyers" element={<BuyerList />} />
          <Route path="/buyers/:id" element={<BuyerProfile />} />
          <Route path="/buyer-inquiries" element={<BuyerInquiryList />} />
          <Route path="/buyer-inquiries/:id" element={<BuyerInquiryDetail />} />

          <Route path="/inventory" element={<ItemList />} />
          <Route path="/inventory/:id" element={<ItemDetail />} />

          <Route path="/warehouse" element={<WarehouseMap />} />
          <Route path="/warehouse/rental-report" element={<RentalReport />} />

          <Route path="/refurbishment" element={<RefurbishmentList />} />

          <Route path="/sales" element={<SaleProposalList />} />
          {/* Direct Sales phase: registered before the dynamic ":id" route
              below, so "direct" is never swallowed as a proposal id. Same
              reasoning for "combined" (Combined Invoice creation). */}
          <Route path="/sales/direct" element={<DirectSaleForm />} />
          <Route path="/sales/combined" element={<CombinedSaleForm />} />
          <Route path="/sales/:id" element={<SaleProposalDetail />} />

          <Route path="/sales-inquiries" element={<SalesInquiryList />} />
          <Route path="/sales-inquiries/:id" element={<SalesInquiryDetail />} />

          <Route element={<RoleRoute roles={['Admin', 'Owner/Approver', 'Warehouse Manager']} />}>
            <Route path="/approvals" element={<ApprovalList />} />
          </Route>

          <Route path="/invoices" element={<InvoiceList />} />
          <Route path="/invoices/:id" element={<InvoiceView />} />

          <Route path="/dispatch" element={<DispatchList />} />
          <Route path="/dispatch/:id" element={<DispatchDetail />} />

          <Route path="/settlements" element={<SettlementList />} />

          <Route path="/reports" element={<ReportsHub />} />

          <Route element={<RoleRoute roles={['Admin']} />}>
            <Route path="/users" element={<UserManagement />} />
            <Route path="/sales-agents" element={<SalesAgentList />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/permissions" element={<ManagePermissions />} />
          </Route>

          <Route element={<RoleRoute roles={['Admin', 'Accounts']} />}>
            <Route path="/sales-agents/commissions" element={<CommissionManagement />} />
            <Route path="/agent-commission-recoveries" element={<AgentCommissionRecoveryList />} />
            <Route path="/owner-settlement-recoveries" element={<OwnerSettlementRecoveryList />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
