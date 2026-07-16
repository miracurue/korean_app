import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/**
 * Route guard for admin-only pages.
 *
 * Renders the nested routes (via <Outlet />) only when the user is
 * authenticated AND has role 'admin'. Otherwise redirects to home page.
 *
 * - loading → spinner (avoid flash of redirect)
 * - !user → redirect to /login
 * - user but not admin → redirect to /
 */
export default function AdminRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-8 h-8 rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-brand-cyan animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
