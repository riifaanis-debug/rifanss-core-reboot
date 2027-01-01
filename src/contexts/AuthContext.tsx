import { invokeFunction } from "@/lib/functions";
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable/index';
import { createLovableAuth } from '@lovable.dev/cloud-auth-js';
import { beginGoogleAttempt, hasGoogleAttempt, clearGoogleAttempt, readGoogleReturn, cleanGoogleReturn, googleError } from '@/lib/google-oauth-return';

interface User {
  id: string;
  fullName?: string;
  name?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  national_id?: string;
  nationalId?: string;
  file_number?: string;
  fileNumber?: string;
  role?: 'admin' | 'user';
}

interface AuthResponse {
  // One-time token issued by the server after a verified OTP / admin password.
  token_hash?: string;
  user?: any;
  token?: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (data: AuthResponse) => Promise<User | null>;
  updateLocalUser: (patch: Partial<User>) => void;
  logout: () => void;
  isLoading: boolean;
  loginWithEmail: (email: string, password: string) => Promise<User>;
  loginWithGoogle: () => Promise<User | null>;
  oauthError: string;
  clearOAuthError: () => void;
  loginWithApple: () => Promise<User>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const normalizeSaudiPhone = (phone: string): string => {
  let cleaned = phone.replace(/\D/g, '');
  if (cleaned.length > 10) cleaned = cleaned.slice(-10);
  return cleaned;
};

export const generateUniqueCustomerNumber = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  return `RF-${year}${month}${day}-${randomPart}`;
};

// Short-lived cookie so same-origin file links (<img>, <a>) can be authorised by the server.
function setFileCookie(token: string | null) {
  if (typeof document === 'undefined') return;
  const base = 'path=/api/public/uploads; SameSite=None; Secure; Partitioned';
  document.cookie = token
    ? `rf_at=${encodeURIComponent(token)}; ${base}; max-age=3600`
    : `rf_at=; ${base}; max-age=0`;
}

async function loadProfile(authUserId: string): Promise<User | null> {
  const [{ data: appUser, error: profileError }, { data: roleRow, error: roleError }] = await Promise.all([
    supabase.from('app_users').select('id, full_name, email, phone, national_id, file_number, role').eq('auth_user_id', authUserId).maybeSingle(),
    supabase.from('user_roles').select('role').eq('user_id', authUserId).eq('role', 'admin').maybeSingle(),
  ]);
  if (profileError || roleError) throw new Error('تعذّر تحميل الحساب.');
  if (!appUser) return null;
  return {
    id: appUser.id,
    fullName: appUser.full_name ?? undefined,
    name: appUser.full_name ?? undefined,
    email: appUser.email ?? undefined,
    phone: appUser.phone ?? undefined,
    mobile: appUser.phone ?? undefined,
    national_id: appUser.national_id ?? undefined,
    nationalId: appUser.national_id ?? undefined,
    file_number: appUser.file_number ?? undefined,
    fileNumber: appUser.file_number ?? undefined,
    role: roleRow ? 'admin' : 'user',
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [oauthError, setOAuthError] = useState('');
  const clearOAuthError = () => setOAuthError('');
  const [oauthReturn] = useState(() => typeof window === 'undefined' ? null : readGoogleReturn(new URL(window.location.href)));
  const [returningFromGoogle] = useState(() => typeof window !== 'undefined' && (hasGoogleAttempt() || oauthReturn?.marker || false));
  const googleReturnPending = useRef(returningFromGoogle);

  const applySession = useCallback(async (session: Session | null) => {
    const reset = () => {
      try { localStorage.removeItem('user'); } catch { /* ignore */ }
      setUser(null); setToken(null); setFileCookie(null);
    };
    if (!session?.user) {
      reset();
      return null;
    }
    let pending: string | null = null;
    try { pending = sessionStorage.getItem('oauth_pending'); } catch { /* private browser */ }
    const googleIdentity = session.user.identities?.some(identity => identity.provider === 'google') ?? false;
    const justReturnedFromGoogle = googleReturnPending.current || pending === 'google' || hasGoogleAttempt();
    const googleCallback = justReturnedFromGoogle || session.user.app_metadata?.provider === 'google';
    const shouldCompleteGoogle = googleCallback || googleIdentity;
    try {
      let profile = await loadProfile(session.user.id);
      if (!profile && shouldCompleteGoogle) {
        const resp = await fetch('/api/public/fn/complete-google-login', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + session.access_token },
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.success) {
          throw new Error(data?.error || 'تعذّر إكمال التسجيل بحساب Google. يرجى المحاولة أو التواصل مع الدعم.');
        }
        profile = await loadProfile(session.user.id);
      }
      if (!profile) throw new Error('لم يتم ربط هذا الحساب بملف عميل. يرجى التواصل مع الدعم.');
      if (googleCallback && profile.role === 'admin') throw new Error('يرجى استخدام تسجيل دخول الإدارة.');
      setToken(session.access_token);
      setFileCookie(session.access_token);
      setUser(profile);
      setOAuthError('');
      try { localStorage.setItem('user', JSON.stringify(profile)); } catch { /* ignore */ }
      if (pending || justReturnedFromGoogle) {
        googleReturnPending.current = false;
        clearGoogleAttempt();
        let path: string | null = null;
        let pendingService = false;
        try {
          sessionStorage.removeItem('oauth_pending');
          path = sessionStorage.getItem('redirect_after_auth');
          sessionStorage.removeItem('redirect_after_auth');
          pendingService = !!sessionStorage.getItem('pending_service_request');
        } catch { /* private browser */ }
        // Only navigate following an OAuth return, not at every token refresh.
        if (pending || justReturnedFromGoogle) {
          if (path && path.startsWith('#/')) window.location.hash = path;
          else if (!pendingService) window.location.hash = profile.role === 'admin' ? '#/admin' : '#/dashboard';
        }
      }
      return profile;
    } catch (err) {
      if (pending || googleCallback || shouldCompleteGoogle) {
        googleReturnPending.current = false;
        clearGoogleAttempt();
        try { sessionStorage.removeItem('oauth_pending'); } catch { /* private browser */ }
        setOAuthError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول. (RF-G06)');
      }
      reset();
      await supabase.auth.signOut().catch(() => undefined);
      return null;
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('rifans_offline_users');
    } catch { /* ignore */ }
    let active = true;
    let queue = Promise.resolve();
    const handle = (session: Session | null) => {
      queue = queue.catch(() => undefined).then(async () => {
        if (!active) return;
        await applySession(session);
        if (active) setIsLoading(false);
      });
    };
    // Capture the URL before the router/Supabase remove the authentication fragment.
    // getSession normally consumes it. If needed, explicitly restore the tokens
    // via Supabase (which validates their session); never trust URL claims alone.
    let initializing = true;
    const initialize = async () => {
      try {
        const initial = await supabase.auth.getSession();
        let session = initial.data.session;
        const callback = oauthReturn;
        const googleReturn = returningFromGoogle || callback?.isReturn;
        let restoreFailed = false;
        if (!session && callback?.accessToken && callback.refreshToken && !callback.error) {
          const restored = await supabase.auth.setSession({
            access_token: callback.accessToken, refresh_token: callback.refreshToken,
          });
          session = restored.data.session;
          restoreFailed = Boolean(restored.error);
        }
        if (!session && googleReturn && active) {
          googleReturnPending.current = false;
          clearGoogleAttempt();
          setOAuthError(restoreFailed ? 'تعذّر اعتماد جلسة المصادقة. (RF-G07)' : googleError(callback?.error || initial.error?.code));
        }
        if (callback?.isReturn) cleanGoogleReturn();
        if (active) await applySession(session);
      } catch {
        if (active && (returningFromGoogle || oauthReturn?.isReturn)) {
          googleReturnPending.current = false;
          clearGoogleAttempt();
          setOAuthError('تعذّر استعادة جلسة تسجيل الدخول. (RF-G08)');
        }
        if (oauthReturn?.isReturn) cleanGoogleReturn();
      } finally {
        initializing = false;
        if (active) setIsLoading(false);
      }
    };
    void initialize();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') {
        setToken(session?.access_token ?? null);
        setFileCookie(session?.access_token ?? null);
        return;
      }
      if (initializing || (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT' && event !== 'USER_UPDATED')) return;
      setTimeout(() => handle(session), 0);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [applySession, oauthReturn, returningFromGoogle]);

  const login = async (data: AuthResponse): Promise<User | null> => {
    googleReturnPending.current = false;
    clearGoogleAttempt();
    try { sessionStorage.removeItem('oauth_pending'); } catch { /* private browser */ }
    setOAuthError('');
    if (!data?.token_hash) throw new Error('تعذّر تسجيل الدخول');
    const { data: res, error } = await supabase.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
    if (error || !res.session) throw new Error('تعذّر تسجيل الدخول، يرجى المحاولة لاحقًا');
    const profile = await applySession(res.session);
    if (!profile) throw new Error('تعذّر تسجيل الدخول، يرجى المحاولة لاحقًا');
    return profile;
  };

  const updateLocalUser = (patch: Partial<User>) => {
    setUser(prev => {
      if (!prev) return prev;
      const next = { ...prev, ...patch, id: prev.id, role: prev.role };
      try { localStorage.setItem('user', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const logout = () => {
    googleReturnPending.current = false;
    clearGoogleAttempt();
    supabase.auth.signOut().finally(() => {
      setUser(null);
      setToken(null);
      setFileCookie(null);
      window.location.hash = '#/';
    });
  };

  const loginWithEmail = async (email: string, password: string): Promise<User> => {
    setIsLoading(true);
    try {
      const { data, error } = await invokeFunction('verify-login', {
        body: { email, password },
      });
      if (error || !data?.success || !data?.token_hash) {
        throw new Error(data?.error || 'بيانات الدخول غير صحيحة');
      }
      const profile = await login({ token_hash: data.token_hash });
      if (!profile) throw new Error('بيانات الدخول غير صحيحة');
      return profile;
    } finally {
      setIsLoading(false);
    }
  };

  const loginWithGoogle = async (): Promise<User | null> => {
    setOAuthError('');
    beginGoogleAttempt();
    googleReturnPending.current = true;
    try {
      const callback = new URL('/', window.location.origin);
      callback.searchParams.set('rf_oauth', 'google');
      const result = await createLovableAuth().signInWithOAuth("google", { redirect_uri: callback.href });
      if (result.error) throw new Error('تعذّر بدء المصادقة بحساب Google. (RF-G09)');
      if (result.redirected) return null;
      if (!result.tokens) throw new Error('لم تصل جلسة المصادقة من Google. (RF-G05)');
      const { data, error } = await supabase.auth.setSession(result.tokens);
      if (error || !data.session) throw new Error('تعذّر اعتماد جلسة المصادقة. (RF-G07)');
      // The SIGNED_IN event completes the verified customer profile.
      return null;
    } catch (error) {
      googleReturnPending.current = false;
      clearGoogleAttempt();
      throw error;
    }
  };

  const loginWithApple = async (): Promise<User> => {
    setIsLoading(true);
    try {
      sessionStorage.setItem('oauth_pending', 'apple');
      const result = await lovable.auth.signInWithOAuth("apple", {
        redirect_uri: window.location.origin,
      });
      if (result.error) {
        sessionStorage.removeItem('oauth_pending');
        throw new Error('فشل تسجيل الدخول بحساب Apple');
      }
      throw new Error('جاري التحويل...');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, login, updateLocalUser, logout, isLoading, loginWithEmail, loginWithGoogle, loginWithApple, oauthError, clearOAuthError }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
