import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LoadingState } from './States';
import ForcedPasswordChangeModal from './ForcedPasswordChangeModal';

export function ProtectedRoute() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingState label="Loading HR Warehouse ERP..." />;
  if (!user) return <Navigate to="/login" replace />;
  // Phase H: blocks every route (the backend blocks every API call the same
  // way, independently - see middleware/auth.js) until the user completes
  // their forced password change. Rendered in place of the whole app, not
  // just a dialog over it, so there is no app underneath to interact with.
  if (user.mustChangePassword) return <ForcedPasswordChangeModal />;
  return <Outlet />;
}

export function RoleRoute({ roles }) {
  const { user } = useAuth();
  if (!roles.includes(user?.role)) {
    return (
      <div className="page">
        <div className="card">
          <h3>Access restricted</h3>
          <p>Your role ({user?.role}) does not have permission to view this page.</p>
        </div>
      </div>
    );
  }
  return <Outlet />;
}
