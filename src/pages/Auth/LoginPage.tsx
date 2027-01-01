import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { startNetwork, type Signal } from './LoginCanvas';
import Brand from './LoginBrand';
import Field from './LoginField';
import './login.css';

// A-F1 split: the animated network canvas lives in LoginCanvas.tsx, the
// brand block in LoginBrand.tsx, the floating-label input in LoginField.tsx
// and all login styles in login.css. This file keeps only the page itself —
// same visuals, same behaviour, same 1.7s "Access granted" flow.

const STAGES = ['Fresh', 'Connected', 'Interested', 'Visit', 'Complete'];

const FEED = [
  { tag: 'Lead', text: 'New lead assigned to telesales' },
  { tag: 'Call', text: 'Call logged and verified' },
  { tag: 'Follow-up', text: 'Follow-up scheduled for tomorrow' },
  { tag: 'Field', text: 'Field visit marked as interested' },
  { tag: 'Expense', text: 'Conveyance entry sent for approval' },
  { tag: 'Sale', text: 'Sale closed and team notified' },
];

type Status = 'idle' | 'loading' | 'success';

export default function LoginPage() {
  const navigate = useNavigate();
  const { user, accountDisabled, clearAccountDisabled } = useAuth();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const tiltRaf = useRef(0);
  const sig = useRef<Signal>({ energy: 0.22, mode: 'idle', burst: 0, ox: 0, oy: 0, pulse: 0 });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');

  const [tick, setTick] = useState(0);
  const [stage, setStage] = useState(0);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    return startNetwork(c, sig);
  }, []);

  useEffect(() => {
    const a = window.setInterval(() => setTick((t) => t + 1), 2600);
    const b = window.setInterval(() => setStage((s) => (s + 1) % STAGES.length), 1700);
    return () => {
      window.clearInterval(a);
      window.clearInterval(b);
    };
  }, []);

  const redirectTimer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearTimeout(redirectTimer.current);
      cancelAnimationFrame(tiltRaf.current);
    },
    []
  );

  const updateOrigin = () => {
    const r = cardRef.current?.getBoundingClientRect();
    if (r) {
      sig.current.ox = r.left + r.width / 2;
      sig.current.oy = r.top + r.height / 2;
    }
  };

  const bump = () => {
    sig.current.energy = Math.min(1.2, sig.current.energy + 0.22);
  };

  const onCardMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const cx = e.clientX;
    const cy = e.clientY;
    cancelAnimationFrame(tiltRaf.current);
    tiltRaf.current = requestAnimationFrame(() => {
      const el = tiltRef.current;
      const card = cardRef.current;
      if (!el || !card) return;
      const r = card.getBoundingClientRect();
      const x = (cx - r.left) / r.width;
      const y = (cy - r.top) / r.height;
      el.style.setProperty('--rx', `${((0.5 - y) * 6).toFixed(2)}deg`);
      el.style.setProperty('--ry', `${((x - 0.5) * 8).toFixed(2)}deg`);
      card.style.setProperty('--cx', `${(x * 100).toFixed(1)}%`);
      card.style.setProperty('--cy', `${(y * 100).toFixed(1)}%`);
    });
  };
  const onCardLeave = () => {
    cancelAnimationFrame(tiltRaf.current);
    const el = tiltRef.current;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // A-F4: a fresh sign-in attempt clears a stale disabled banner; if
    // this account is still disabled, AuthContext re-sets it after fetch.
    clearAccountDisabled();
    if (status !== 'idle') return;

    // A-F8: misconfigured deploy — never attempt sign-in against the
    // placeholder Supabase project; tell the user to contact the admin.
    if (!isSupabaseConfigured) {
      setError('App not configured — contact admin');
      return;
    }

    const trimmed = email.trim();
    if (!trimmed || !password) {
      setError('Enter your email and password to continue.');
      return;
    }

    setError('');
    setStatus('loading');
    updateOrigin();
    sig.current.mode = 'loading';

    const { error: authError } = await supabase.auth.signInWithPassword({
      email: trimmed,
      password,
    });

    if (authError) {
      sig.current.mode = 'idle';
      setStatus('idle');
      setError(
        /invalid login credentials/i.test(authError.message)
          ? 'Incorrect email or password.'
          : 'Unable to sign in right now. Please try again.'
      );
      return;
    }

    sig.current.mode = 'success';
    sig.current.burst += 1;
    setStatus('success');
    redirectTimer.current = window.setTimeout(() => navigate('/', { replace: true }), 1700);
  };

  // Forgot password (Ricky, 31 Dec 2026): opens WhatsApp to the
  // admin's number with the reset message pre-filled, carrying the
  // email / employee ID typed above — the user only presses Send.
  const handleForgotPassword = () => {
    const trimmed = email.trim();
    if (!trimmed) {
      setError('Enter your email / employee ID above first, then tap Forgot password.');
      document.getElementById('email')?.focus();
      return;
    }
    const message =
      'Sir, I forgot my Connect Pro password. Please reset it.\n' +
      `Email / Employee ID: ${trimmed}`;
    window.open(
      `https://wa.me/918377919293?text=${encodeURIComponent(message)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  // A-F4: a disabled account is signed out by AuthContext; surface the
  // reason here instead of a generic auth error. Shown until the next
  // sign-in attempt (handleSubmit clears it).
  const disabledMessage = accountDisabled ? 'Your account is disabled — contact admin.' : '';
  const shownError = disabledMessage || error;
  const hasError = Boolean(shownError);

  const visibleFeed = [0, 1, 2, 3].map((i) => {
    const abs = tick - i;
    const idx = ((abs % FEED.length) + FEED.length) % FEED.length;
    return { abs, item: FEED[idx], depth: i };
  });

  // A-F5: already signed in → go home instead of showing the form again.
  // Guarded on status === 'idle' so a fresh sign-in still plays the 1.7s
  // "Access granted" flow: the auth listener sets `user` while this form
  // is in 'loading'/'success', and that must not cut the animation short.
  if (user && status === 'idle') return <Navigate to="/" replace />;

  return (
    <div className="cp-root relative min-h-screen w-full overflow-hidden bg-[#0b1433] text-slate-100">
      <div className="cp-aurora cp-aurora-a" aria-hidden />
      <div className="cp-aurora cp-aurora-b" aria-hidden />
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-0" aria-hidden />
      <div className="cp-vignette" aria-hidden />

      <div className="relative z-10 mx-auto grid min-h-screen max-w-7xl grid-cols-1 lg:grid-cols-[1.2fr_1fr]">
        <section className="hidden flex-col justify-center gap-10 px-12 py-14 lg:flex">
          <Brand align="left" />

          <div className="max-w-xl space-y-4">
            <div className="cp-rise cp-panel p-6" style={{ animationDelay: '900ms' }}>
              <div className="mb-5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                  Pipeline
                </span>
                <span className="flex items-center gap-2 text-xs text-emerald-300/90">
                  <span className="cp-live-dot" />
                  Live
                </span>
              </div>
              <div className="relative">
                <div className="absolute left-0 right-0 top-[7px] h-px bg-white/10" />
                <div
                  className="cp-progress absolute left-0 top-[7px] h-px"
                  style={{ width: `${(stage / (STAGES.length - 1)) * 100}%` }}
                />
                <ol className="relative flex justify-between">
                  {STAGES.map((s, i) => (
                    <li key={s} className="flex flex-col items-center gap-3">
                      <span
                        className={`cp-node ${i <= stage ? 'is-reached' : ''} ${
                          i === stage ? 'is-current' : ''
                        }`}
                      />
                      <span
                        className={`text-[11px] transition-colors duration-500 ${
                          i === stage ? 'text-white' : i < stage ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {s}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="cp-rise cp-panel relative p-5" style={{ animationDelay: '1050ms' }}>
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                System activity
              </p>
              <ul className="relative h-[136px] overflow-hidden">
                {visibleFeed.map(({ abs, item, depth }) => (
                  <li
                    key={abs}
                    className="cp-feed-item flex items-center gap-3 py-[6px]"
                    style={{ opacity: 1 - depth * 0.28 }}
                  >
                    <span className="cp-tag">{item.tag}</span>
                    <span className="truncate text-sm text-slate-300">{item.text}</span>
                  </li>
                ))}
              </ul>
              <div className="cp-feed-fade" aria-hidden />
            </div>
          </div>
        </section>

        <section className="cp-side flex flex-col items-center justify-center px-5 py-10 sm:px-8">
          <div className="mb-8 w-full max-w-[420px] lg:hidden">
            <Brand align="center" compact />
          </div>

          <div className="w-full max-w-[420px] cp-rise" style={{ animationDelay: '700ms' }}>
            <div
              ref={tiltRef}
              className="cp-tilt"
              onPointerMove={onCardMove}
              onPointerLeave={onCardLeave}
            >
              <div ref={cardRef} className="cp-card">
                <div className="cp-card-glow" aria-hidden />
                <div className="cp-card-sheen" aria-hidden />

                <div className="mb-7">
                  <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] text-slate-300">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                    Secure connection established
                  </div>
                  <h2 className="cp-heading text-[26px] text-white">Welcome back</h2>
                  <p className="mt-1.5 text-sm text-slate-400">
                    Sign in to continue to your workspace.
                  </p>
                </div>

                {/* A-F8: show the misconfiguration up front, before any
                    sign-in attempt, instead of a generic auth error. */}
                {!isSupabaseConfigured && (
                  <p
                    className="mb-4 flex items-start gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-300"
                    role="alert"
                  >
                    <AlertCircle className="mt-[1px] h-4 w-4 shrink-0" />
                    App not configured — contact admin
                  </p>
                )}

                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <Field
                    id="email"
                    label="Email address"
                    type="email"
                    value={email}
                    onChange={(v) => {
                      setEmail(v);
                      bump();
                    }}
                    autoComplete="email"
                    invalid={hasError}
                    disabled={status !== 'idle'}
                    icon={<Mail className="h-4 w-4" />}
                  />

                  <Field
                    id="password"
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(v) => {
                      setPassword(v);
                      bump();
                    }}
                    autoComplete="current-password"
                    invalid={hasError}
                    disabled={status !== 'idle'}
                    icon={<Lock className="h-4 w-4" />}
                    onKeyEvent={(e) => setCapsOn(e.getModifierState('CapsLock'))}
                    trailing={
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="rounded-md p-1.5 text-slate-400 transition-colors hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        tabIndex={-1}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    }
                  />

                  <div className={`cp-msg ${hasError || capsOn ? 'is-open' : ''}`} aria-live="polite">
                    <div className="overflow-hidden">
                      {hasError ? (
                        <p className="flex items-start gap-2 pt-1 text-[13px] text-rose-300">
                          <AlertCircle className="mt-[1px] h-4 w-4 shrink-0" />
                          {shownError}
                        </p>
                      ) : capsOn ? (
                        <p className="pt-1 text-[13px] text-amber-300/90">Caps Lock is on.</p>
                      ) : null}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={status !== 'idle' || !isSupabaseConfigured}
                    className={`cp-btn ${status === 'success' ? 'is-success' : ''}`}
                  >
                    <span className="cp-btn-bg" aria-hidden />
                    <span className="relative z-10 flex items-center justify-center gap-2">
                      {status === 'idle' && (
                        <>
                          Sign in
                          <ArrowRight className="cp-arrow h-4 w-4" />
                        </>
                      )}
                      {status === 'loading' && (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Authenticating
                        </>
                      )}
                      {status === 'success' && (
                        <>
                          <Check className="cp-check h-4 w-4" />
                          Access granted
                        </>
                      )}
                    </span>
                    {status === 'loading' && <span className="cp-btn-load" aria-hidden />}
                  </button>
                </form>

                <p className="mt-6 text-center text-xs text-slate-400">
                  Forgot your password?{' '}
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="font-semibold text-emerald-400 underline-offset-2 transition-colors hover:text-emerald-300 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 rounded"
                  >
                    WhatsApp the admin
                  </button>
                </p>
              </div>
            </div>

            <p className="mt-6 text-center text-[11px] text-slate-500">
              Protected by role-based access control
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
