import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiFetch, AUTH_LOGOUT_EVENT, setToken, getToken } from './api';
import type { AuthResponse, MeResponse, User } from '../types/api';

export interface AuthContextValue {
  /** The authenticated user, or null when logged out / not yet loaded. */
  user: User | null;
  /** The raw JWT string, or null. */
  token: string | null;
  /** True while the initial /auth/me bootstrap is in flight. */
  loading: boolean;
  /** POST /api/auth/login. Throws ApiRequestError on failure. */
  login: (email: string, password: string) => Promise<User>;
  /** POST /api/auth/register. Throws ApiRequestError on failure. */
  register: (email: string, password: string) => Promise<User>;
  /** Clears token + user state and redirects to /login. */
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [loading, setLoading] = useState<boolean>(() => getToken() !== null);

  const navigate = useNavigate();
  const location = useLocation();

  // Bootstrap: if a token exists in storage, validate it via /auth/me.
  useEffect(() => {
    const stored = getToken();
    if (!stored) {
      // loading already initializes to false when there's no stored token
      // (see useState initializer above), so no setState is needed here.
      return;
    }

    let cancelled = false;
    // loading already initializes to true when a stored token exists (see
    // useState initializer above), so no setState is needed here.

    apiFetch<MeResponse>('/auth/me', { logoutOn401: false })
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
      })
      .catch(() => {
        if (cancelled) return;
        // Token is invalid/expired — drop it silently.
        setToken(null);
        setTokenState(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Listen for forced logout events dispatched by apiFetch on 401.
  useEffect(() => {
    const handleForcedLogout = () => {
      setToken(null);
      setTokenState(null);
      setUser(null);
      // Avoid redirect loops when already on an auth page.
      if (location.pathname !== '/login' && location.pathname !== '/register') {
        navigate('/login', { replace: true });
      }
    };
    window.addEventListener(AUTH_LOGOUT_EVENT, handleForcedLogout as EventListener);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, handleForcedLogout as EventListener);
  }, [navigate, location.pathname]);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const data = await apiFetch<AuthResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async (email: string, password: string): Promise<User> => {
    const data = await apiFetch<AuthResponse>('/auth/register', {
      method: 'POST',
      body: { email, password },
    });
    setToken(data.token);
    setTokenState(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setTokenState(null);
    setUser(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, token, loading, login, register, logout }),
    [user, token, loading, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Access the auth context. Must be rendered inside <AuthProvider>. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
