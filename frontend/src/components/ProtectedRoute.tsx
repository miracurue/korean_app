import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/**
 * Route guard: renders the nested routes (via <Outlet />) only when the user is
 * authenticated. Otherwise redirects to /login, preserving the attempted
 * location so the login page can bounce the user back after success.
 *
 * While the AuthProvider is still bootstrapping (validating the stored token),
 * we render nothing to avoid a flash of the login redirect.
 */
export default function ProtectedRoute() {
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

  return <Outlet />;
}
