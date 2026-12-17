import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setAccessToken, setOnAuthFailure } from '../services/api';
import { AuthUser } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
  hasPermission: (perm: string) => boolean;
  hasAnyPermission: (...perms: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    try {
      const res = await api.post('/auth/refresh');
      const token = res.data?.data?.accessToken;
      const usr = res.data?.data?.user;
      if (token && usr) {
        setAccessToken(token);
        setUser(usr);
        return true;
      }
      setAccessToken(null);
      setUser(null);
      return false;
    } catch {
      setAccessToken(null);
      setUser(null);
      return false;
    }
  }, []);

  useEffect(() => {
    setOnAuthFailure(() => {
      setAccessToken(null);
      setUser(null);
    });
    refreshSession().finally(() => setLoading(false));
  }, [refreshSession]);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    const { accessToken, user: loggedInUser } = res.data.data;
    setAccessToken(accessToken);
    setUser(loggedInUser);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  };

  const hasPermission = useCallback(
    (perm: string) => Boolean(user?.permissions.includes(perm)),
    [user],
  );

  const hasAnyPermission = useCallback(
    (...perms: string[]) => perms.some((p) => user?.permissions.includes(p)),
    [user],
  );

  return (
    <AuthContext.Provider
      value={{ user, loading, login, logout, refreshSession, hasPermission, hasAnyPermission }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
