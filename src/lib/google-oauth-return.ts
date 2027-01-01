// OAuth callback handling for both top-level redirects and browsers that open a new tab.
const KEY = 'rifans_google_pending_v2';
const MAX_AGE = 15 * 60 * 1000;
const AUTH_FIELDS = ['access_token', 'refresh_token', 'error', 'error_code', 'error_description', 'provider_token', 'provider_refresh_token', 'code', 'token_type', 'expires_in', 'expires_at', 'type'];

export function readGoogleReturn(url: URL) {
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const get = (key: string) => fragment.get(key) || url.searchParams.get(key);
  const isAuthHash = AUTH_FIELDS.slice(0, 8).some(key => fragment.has(key));
  const marker = url.searchParams.get('rf_oauth') === 'google';
  const error = get('error_code') || get('error');
  const accessToken = get('access_token');
  const refreshToken = get('refresh_token');
  const code = get('code');
  return { marker, isAuthHash, error, accessToken, refreshToken, code,
    isReturn: marker || isAuthHash || Boolean(error || accessToken || code) };
}

export function beginGoogleAttempt() {
  try { sessionStorage.setItem('oauth_pending', 'google'); } catch { /* private browser */ }
  try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private browser */ }
}

export function hasGoogleAttempt() {
  try { if (sessionStorage.getItem('oauth_pending') === 'google') return true; } catch { /* private browser */ }
  try {
    const stamp = Number(localStorage.getItem(KEY));
    return stamp > 0 && Date.now() - stamp >= 0 && Date.now() - stamp < MAX_AGE;
  } catch { return false; }
}

export function clearGoogleAttempt() {
  try { if (sessionStorage.getItem('oauth_pending') === 'google') sessionStorage.removeItem('oauth_pending'); } catch { /* private browser */ }
  try { localStorage.removeItem(KEY); } catch { /* private browser */ }
}

export function cleanGoogleReturn() {
  const url = new URL(window.location.href);
  const callback = readGoogleReturn(url);
  if (!callback.isReturn) return;
  url.searchParams.delete('rf_oauth');
  AUTH_FIELDS.forEach(key => url.searchParams.delete(key));
  if (callback.isAuthHash) url.hash = '';
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

export function googleError(error?: string | null): string {
  if (error === 'access_denied' || error === 'user_cancelled') return 'تم إلغاء السماح بتسجيل الدخول. (RF-G01)';
  if (error === 'redirect_uri_mismatch' || error === 'invalid_redirect_uri') return 'تعذّر الرجوع إلى رابط الموقع المعتمد. (RF-G02)';
  if (error === 'server_error' || error === 'unexpected_failure') return 'أعاد مزوّد المصادقة خطأ أثناء إتمام الدخول. (RF-G03)';
  if (error) return 'رفض مزوّد المصادقة إكمال الدخول. (RF-G04)';
  return 'لم تصل جلسة Google إلى الموقع بعد السماح. افتح الموقع في Safari أو Chrome وحاول مرة واحدة. (RF-G05)';
}
