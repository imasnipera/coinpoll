import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  Ticket,
} from 'lucide-react';
import { apiFetch, rememberSessionInMemory, setSessionToken } from '../lib/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { AuthUser } from '../types/coinpoll';
import { CoinPollLogo } from './BrandMark';
import { CaptchaChallenge } from './CaptchaChallenge';

interface WelcomeAndAuthProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  ownerSetupStatus: { needsClaim: boolean; ownerEmail: string } | null;
  initialView?: 'welcome' | 'login' | 'register' | 'forgot' | 'reset';
  resetTokenFromUrl?: string;
  onAuthSuccess: (user: AuthUser, extras?: { previewVerificationUrl?: string; welcomeMessage?: string }) => void;
}

const TOS_POINTS = [
  'You must be at least 13 years old to create or use a CoinPoll account.',
  'Use a public nickname only — never share your real first or last name publicly.',
  'No impersonation of other users, creators, or platform administrators.',
  'No scams, vote manipulation, coordinated spam, bots, or duplicate fake accounts.',
  'No harassment, hate speech, or abusive behavior in polls or comments.',
  'Coins are virtual platform credits with zero real-world monetary value.',
  'Coins cannot be withdrawn, sold, or exchanged for real money or real-world goods.',
  'Accounts may be suspended or permanently banned for violating these rules.',
  'All users must follow applicable local, national, and international laws.',
];

export function WelcomeAndAuth({
  theme,
  onToggleTheme,
  ownerSetupStatus,
  initialView = 'welcome',
  resetTokenFromUrl = '',
  onAuthSuccess,
}: WelcomeAndAuthProps) {
  const [view, setView] = useState<'welcome' | 'login' | 'register' | 'forgot' | 'reset' | 'google-onboarding' | 'owner-claim'>(
    initialView,
  );
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [confirmedAge13, setConfirmedAge13] = useState(false);
  const [tosSaved, setTosSaved] = useState(false);

  // Form states
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [promoCode, setPromoCode] = useState('');

  // Forgot/Reset
  const [resetToken, setResetToken] = useState(resetTokenFromUrl);
  const [newPassword, setNewPassword] = useState('');
  const [previewResetUrl, setPreviewResetUrl] = useState<string | null>(null);

  // Google onboarding
  const [pendingGoogleIdToken, setPendingGoogleIdToken] = useState('');
  const [pendingGoogleEmail, setPendingGoogleEmail] = useState('');

  // Owner first-run claim
  const [ownerClaimPassword, setOwnerClaimPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // CAPTCHA state
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaRefresh, setCaptchaRefresh] = useState(0);

  const handleCaptchaChange = useCallback((token: string, answer: string) => {
    setCaptchaToken(token);
    setCaptchaAnswer(answer);
  }, []);

  const canEnter = acceptedTerms && confirmedAge13;

  async function ensureTosPersisted(): Promise<boolean> {
    if (tosSaved) return true;
    if (!canEnter) {
      setError('Please check both mandatory confirmations to continue.');
      return false;
    }
    try {
      await apiFetch('/api/tos-accept', {
        method: 'POST',
        body: JSON.stringify({
          acceptedTerms: true,
          confirmedAge13Plus: true,
          fingerprint: navigator.userAgent.slice(0, 64),
        }),
      });
      setTosSaved(true);
      return true;
    } catch (err: any) {
      setError(err.message || 'Unable to record Terms acceptance.');
      return false;
    }
  }

  async function handleProceedFromWelcome(target: 'register' | 'login') {
    setError(null);
    const ok = await ensureTosPersisted();
    if (ok) setView(target);
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!canEnter) {
      setError('You must accept the Terms of Service and confirm you are 13+.');
      return;
    }
    if (!captchaToken || !captchaAnswer.trim()) {
      setError('Please enter the CAPTCHA security code.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email,
          username,
          password,
          dateOfBirth,
          acceptedTerms: true,
          confirmedAge13Plus: true,
          captchaToken,
          captchaAnswer: captchaAnswer.trim(),
          promoCode: promoCode.trim() || undefined,
        }),
      });
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        previewVerificationUrl: data.previewVerificationUrl,
        welcomeMessage: data.message,
      });
    } catch (err: any) {
      setError(err.message || 'Registration failed.');
      setCaptchaRefresh((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, rememberMe }),
      });
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        previewVerificationUrl: data.previewVerificationUrl,
      });
    } catch (err: any) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  const mapGoogleAuthError = useCallback((err: any): string => {
    const code = err?.code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Google sign-in popup was closed before finishing. Please try again.';
    }
    if (code === 'auth/popup-blocked') {
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site or open CoinPoll in a new tab and try again.';
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return `Google sign-in is not authorized on ${host} yet. Please open CoinPoll from the main app URL or add this domain in Firebase Auth.`;
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error while connecting to Google. Check your connection and try again.';
    }
    if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/internal-error') {
      return 'Your browser blocked embedded Google authentication storage. Allow popups/cookies or open CoinPoll in a standalone browser tab.';
    }
    return err?.message || 'Google sign-in failed. Please try again.';
  }, []);

  const finishFirebaseSignIn = useCallback(
    async (idToken: string) => {
      const data = await apiFetch('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      if (data.needsOnboarding) {
        setPendingGoogleIdToken(idToken);
        setPendingGoogleEmail(data.email || '');
        setView('google-onboarding');
        return;
      }
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        welcomeMessage: data.welcomeBonusJustAwarded
          ? "Welcome to CoinPoll! You've received 500,000 coins."
          : undefined,
      });
    },
    [onAuthSuccess],
  );

  useEffect(() => {
    let cancelled = false;
    getRedirectResult(auth)
      .then(async (cred) => {
        if (cancelled || !cred) return;
        setLoading(true);
        try {
          const idToken = await cred.user.getIdToken();
          await finishFirebaseSignIn(idToken);
        } catch (err: any) {
          if (!cancelled) {
            setError(mapGoogleAuthError(err));
            setView('login');
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })
      .catch((err: any) => {
        if (!cancelled && err?.code) {
          setError(mapGoogleAuthError(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [finishFirebaseSignIn, mapGoogleAuthError]);

  async function handleGoogleSignIn() {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      await finishFirebaseSignIn(idToken);
    } catch (err: any) {
      const code = err?.code;
      const isTopWindow = typeof window !== 'undefined' && window.self === window.top;
      if (
        isTopWindow &&
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await signInWithRedirect(auth, googleAuthProvider);
          return;
        } catch (redirectErr: any) {
          setError(mapGoogleAuthError(redirectErr));
        }
      } else {
        setError(mapGoogleAuthError(err));
      }
    } finally {
      setLoading(false);
    }
  }

  const [showPrivateModal, setShowPrivateModal] = useState(false);
  const [privateDob, setPrivateDob] = useState('');

  async function handlePrivateSignIn() {
    setError(null);
    setInfo(null);
    if (!privateDob) {
      setError('Please enter your date of birth.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/private', {
        method: 'POST',
        body: JSON.stringify({ dateOfBirth: privateDob }),
      });
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        welcomeMessage: data.message || "Welcome to CoinPoll! You've received 500,000 coins in private mode.",
      });
    } catch (err: any) {
      setError(err.message || 'Unable to start private session.');
    } finally {
      setLoading(false);
      setShowPrivateModal(false);
    }
  }

  async function handleGoogleOnboarding(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!canEnter) {
      setError('You must accept the Terms of Service and confirm you are at least 13 years old.');
      return;
    }
    if (!captchaToken || !captchaAnswer.trim()) {
      setError('Please enter the CAPTCHA security code.');
      return;
    }
    setLoading(true);
    try {
      const freshIdToken =
        (await auth.currentUser?.getIdToken().catch(() => null)) || pendingGoogleIdToken;
      const data = await apiFetch('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({
          idToken: freshIdToken,
          username,
          dateOfBirth,
          acceptedTerms: true,
          confirmedAge13Plus: true,
          captchaToken,
          captchaAnswer: captchaAnswer.trim(),
          promoCode: promoCode.trim() || undefined,
        }),
      });
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        welcomeMessage: data.promoApplied
          ? `Welcome to CoinPoll! You received 500,000 starting coins + ${Number(data.promoApplied.rewardCoins).toLocaleString('en-US')} coins from code ${data.promoApplied.code}.`
          : data.welcomeBonusJustAwarded
            ? "Welcome to CoinPoll! You've received 500,000 coins."
            : undefined,
      });
    } catch (err: any) {
      setError(err.message || 'Could not finish Google sign-up.');
      setCaptchaRefresh((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setInfo(data.message);
      if (data.previewResetUrl) setPreviewResetUrl(data.previewResetUrl);
    } catch (err: any) {
      setError(err.message || 'Unable to request password reset.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword }),
      });
      setInfo(data.message);
      setView('login');
    } catch (err: any) {
      setError(err.message || 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  }

  async function handleOwnerClaim(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiFetch('/api/auth/owner-claim', {
        method: 'POST',
        body: JSON.stringify({
          email: ownerSetupStatus?.ownerEmail || 'karok@ik.me',
          password: ownerClaimPassword,
        }),
      });
      setSessionToken(data.token);
      rememberSessionInMemory(data.user, data.token);
      onAuthSuccess(data.user, {
        previewVerificationUrl: data.previewVerificationUrl,
        welcomeMessage: data.verificationNotice,
      });
    } catch (err: any) {
      setError(err.message || 'Failed to initialize Owner account.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800/80 px-6 py-4 flex items-center justify-between gap-8">
        <CoinPollLogo size={34} />
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-[#151922] text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {view !== 'welcome' && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setInfo(null);
                setView('welcome');
              }}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full flex justify-center"
          >
        {view === 'welcome' && (
          <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-8 items-stretch">
            {/* Left Intro Column */}
            <div className="lg:col-span-6 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 flex flex-col justify-between">
              <div>
                <CoinPollLogo size={48} showWordmark={false} className="mb-6" />
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                  Welcome to CoinPoll
                </h1>
                <p className="mt-2 text-base font-medium text-[#8B5CF6]">
                  Your Opinion. Your Coins. Your Poll.
                </p>
                <p className="mt-4 text-slate-600 dark:text-slate-300 leading-relaxed text-[15px]">
                  Create community polls, stake virtual coins on the outcomes you believe in, earn
                  proportional rewards from winning pools, send gifts to friends, and climb the
                  global leaderboard.
                </p>

                <div className="mt-8 grid grid-cols-3 gap-4 pt-6 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      500,000
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Starting coins
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-xl font-bold text-emerald-500 tabular-nums">
                      100%
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Pool payouts
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-xl font-bold text-[#3B82F6] tabular-nums">
                      0.3%
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Gift transfer tax
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
                {error && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={!canEnter || loading}
                    onClick={() => handleProceedFromWelcome('register')}
                    className="w-full py-3 px-5 rounded-xl font-semibold text-sm text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Create Account
                  </button>
                  <button
                    type="button"
                    disabled={!canEnter || loading}
                    onClick={() => handleProceedFromWelcome('login')}
                    className="w-full py-3 px-5 rounded-xl font-semibold text-sm border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Log In
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!canEnter || loading}
                  onClick={handleGoogleSignIn}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white text-[#4285F4] font-bold text-[11px]">
                    G
                  </span>
                  {loading ? 'Connecting Google...' : 'Continue with Google'}
                </button>
                <button
                  type="button"
                  disabled={!canEnter || loading}
                  onClick={() => setShowPrivateModal(true)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium transition-colors cursor-pointer flex items-center justify-center gap-2 text-slate-700 dark:text-slate-200"
                >
                  <Lock className="w-4 h-4 text-[#8B5CF6]" />
                  Go Private
                </button>
                {!canEnter && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Accept both confirmations on the right to continue.
                  </p>
                )}
              </div>
            </div>

            {/* Right Terms of Service Panel */}
            <div className="lg:col-span-6 bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2.5 mb-4">
                  <ShieldCheck className="w-5 h-5 text-[#8B5CF6]" />
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    Terms of Service & Community Rules
                  </h2>
                </div>
                <div className="max-h-72 overflow-y-auto pr-2 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                  {TOS_POINTS.map((point, idx) => (
                    <div key={idx} className="flex items-start gap-2.5 leading-relaxed">
                      <span className="font-mono text-xs text-slate-400 mt-1 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span>{point}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-3.5">
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => {
                      setAcceptedTerms(e.target.checked);
                      setError(null);
                    }}
                    className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-[#8B5CF6]"
                  />
                  <span className="text-sm text-slate-700 dark:text-slate-200">
                    I have read and agree to the Terms of Service.
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmedAge13}
                    onChange={(e) => {
                      setConfirmedAge13(e.target.checked);
                      setError(null);
                    }}
                    className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-[#8B5CF6]"
                  />
                  <span className="text-sm text-slate-700 dark:text-slate-200">
                    I confirm that I am at least 13 years old.
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}

        {view === 'register' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Create your account
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Use a public nickname only. Your email and date of birth remain private.
            </p>

            {error && (
              <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleRegister} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Public Nickname / Username
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. pixel_oracle"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Email Address (Private)
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Date of Birth (Private · Must be 13+)
                </label>
                <input
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Password (min. 8 characters)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {!tosSaved && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 accent-[#8B5CF6]"
                    />
                    <span>I have read and agree to the Terms of Service.</span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmedAge13}
                      onChange={(e) => setConfirmedAge13(e.target.checked)}
                      className="mt-0.5 accent-[#8B5CF6]"
                    />
                    <span>I confirm that I am at least 13 years old.</span>
                  </label>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Redeem Code (Optional)
                </label>
                <div className="relative">
                  <Ticket className="w-4 h-4 text-[#8B5CF6] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={32}
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    placeholder="Enter promo code for bonus coins"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono uppercase tracking-wider focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <CaptchaChallenge
                refreshSignal={captchaRefresh}
                onChange={handleCaptchaChange}
              />

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? 'Creating account...' : 'Create Account'}
              </button>
            </form>

            <div className="mt-4">
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white text-[#4285F4] font-bold text-[11px]">
                  G
                </span>
                {loading ? 'Connecting Google...' : 'Continue with Google'}
              </button>
            </div>

            <p className="mt-5 text-center text-sm text-slate-500 dark:text-slate-400">
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('login');
                }}
                className="text-[#8B5CF6] hover:underline font-medium cursor-pointer"
              >
                Log In
              </button>
            </p>
          </div>
        )}

        {view === 'login' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Sign in to CoinPoll
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Enter your email address and password to continue.
            </p>

            {error && (
              <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {info && (
              <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-sm">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            <form onSubmit={handleLogin} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    aria-label="Show or hide password"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#8B5CF6]"
                  />
                  Remember me
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setInfo(null);
                    setView('forgot');
                  }}
                  className="text-[#3B82F6] hover:underline font-medium cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Log In'}
              </button>
            </form>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-sm font-medium transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-white text-[#4285F4] font-bold text-[11px]">
                  G
                </span>
                {loading ? 'Connecting Google...' : 'Continue with Google'}
              </button>

              {ownerSetupStatus?.needsClaim && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView('owner-claim');
                  }}
                  className="w-full py-2.5 px-4 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15 text-amber-400 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  First-Run Main Owner Setup ({ownerSetupStatus.ownerEmail})
                </button>
              )}
            </div>

            <p className="mt-5 text-center text-sm text-slate-500 dark:text-slate-400">
              New to CoinPoll?{' '}
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('register');
                }}
                className="text-[#8B5CF6] hover:underline font-medium cursor-pointer"
              >
                Create Account
              </button>
            </p>
          </div>
        )}

        {view === 'owner-claim' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Initialize Main Owner Account
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Set the initial password for <span className="font-mono text-amber-400">{ownerSetupStatus?.ownerEmail || 'karok@ik.me'}</span>.
              Email ownership verification will still be required before administrative access unlocks.
            </p>

            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                {error}
              </div>
            )}

            <form onSubmit={handleOwnerClaim} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Owner Email
                </label>
                <input
                  type="email"
                  disabled
                  value={ownerSetupStatus?.ownerEmail || 'karok@ik.me'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm opacity-75"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Initial Owner Password (min. 10 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={ownerClaimPassword}
                  onChange={(e) => setOwnerClaimPassword(e.target.value)}
                  placeholder="Create a strong Owner password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                {loading ? 'Provisioning Owner...' : 'Claim & Initialize Owner Account'}
              </button>
            </form>
          </div>
        )}

        {view === 'google-onboarding' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Complete your CoinPoll profile
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Signed in with {pendingGoogleEmail}. Choose your public nickname and confirm your age.
            </p>
            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                {error}
              </div>
            )}
            <form onSubmit={handleGoogleOnboarding} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Public Nickname
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. neon_predictor"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Date of Birth (Private · Must be 13+)
                </label>
                <input
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 accent-[#8B5CF6]"
                />
                I agree to the CoinPoll Terms of Service.
              </label>
              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={confirmedAge13}
                  onChange={(e) => setConfirmedAge13(e.target.checked)}
                  className="mt-0.5 accent-[#8B5CF6]"
                />
                I confirm that I am at least 13 years old.
              </label>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Redeem Code (Optional)
                </label>
                <div className="relative">
                  <Ticket className="w-4 h-4 text-[#8B5CF6] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={32}
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    placeholder="Enter promo code for bonus coins"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono uppercase tracking-wider focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <CaptchaChallenge
                refreshSignal={captchaRefresh}
                onChange={handleCaptchaChange}
              />

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                {loading ? 'Finishing setup...' : 'Finish & Enter CoinPoll'}
              </button>
            </form>
          </div>
        )}

        {view === 'forgot' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Forgot password
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Enter your account email and we will send a password reset link.
            </p>
            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                {error}
              </div>
            )}
            {info && (
              <div className="mt-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-sm space-y-2">
                <div>{info}</div>
                {previewResetUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const u = new URL(previewResetUrl);
                      setResetToken(u.searchParams.get('resetToken') || '');
                      setView('reset');
                    }}
                    className="text-xs underline font-semibold cursor-pointer"
                  >
                    Open Reset Password Form
                  </button>
                )}
              </div>
            )}
            <form onSubmit={handleForgotPassword} className="mt-6 space-y-4">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                {loading ? 'Sending...' : 'Send Reset Link'}
              </button>
            </form>
            <button
              type="button"
              onClick={() => setView('login')}
              className="mt-4 text-sm text-slate-500 hover:text-slate-200 cursor-pointer"
            >
              Back to Log In
            </button>
          </div>
        )}

        {view === 'reset' && (
          <div className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Set new password
            </h1>
            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-500 text-sm">
                {error}
              </div>
            )}
            <form onSubmit={handleResetPassword} className="mt-6 space-y-4">
              <input
                type="text"
                required
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Reset token"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm font-mono"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min. 8 characters)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white font-semibold text-sm cursor-pointer"
              >
                {loading ? 'Updating...' : 'Reset Password'}
              </button>
            </form>
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      {showPrivateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-md bg-white dark:bg-[#151922] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 text-[#8B5CF6] flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Go Private Mode
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Secure anonymous instant session
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              You can&apos;t log in on other devices. Your username will be like <code className="font-mono text-xs text-[#8B5CF6] bg-slate-100 dark:bg-[#0B0D12] px-1.5 py-0.5 rounded">privateuser1</code>. You can change this and secure your account if you link an email and password or link with Google later.
            </p>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Date of Birth (Must be 13+)
              </label>
              <input
                type="date"
                required
                value={privateDob}
                onChange={(e) => setPrivateDob(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPrivateModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handlePrivateSignIn}
                className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Creating Private Account...' : 'Create Private Account Now'}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
    </MotionConfig>
  );
}
