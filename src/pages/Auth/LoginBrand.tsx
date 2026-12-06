import { useEffect, useState } from 'react';

// Moved verbatim from src/pages/Auth/LoginPage.tsx (A-F1 split) — no
// behaviour change. The animated "Connect Pro" brand block shown on the
// login screen (desktop hero + compact mobile version).

export const WORDS = ['Leads', 'Calls', 'Field Visits', 'Expenses', 'Sales'];

export default function Brand({ align, compact }: { align: 'left' | 'center'; compact?: boolean }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setI((n) => (n + 1) % WORDS.length), 2200);
    return () => window.clearInterval(t);
  }, []);

  const center = align === 'center';
  const size = compact ? 'clamp(1.6rem, 7vw, 2rem)' : 'clamp(1.9rem, 2.6vw, 2.4rem)';

  return (
    <div className={center ? 'text-center' : ''}>
      <div className={`cp-rise flex items-center gap-3.5 ${center ? 'justify-center' : ''}`}>
        <div className="w-12 h-12 shrink-0 bg-blue-600 rounded-2xl flex items-center justify-center font-bold text-xl italic text-white shadow-xl shadow-blue-500/20 -rotate-3">
          C+
        </div>
        <h1 className="cp-brand" style={{ fontSize: size }} aria-label="Connect Pro">
          <span className="cp-word-wrap" aria-hidden>
            {'Connect'.split('').map((c, k) => (
              <span key={k} className="cp-letter" style={{ animationDelay: `${250 + k * 60}ms` }}>
                {c}
              </span>
            ))}
          </span>{' '}
          <span className="cp-pro cp-letter" style={{ animationDelay: '720ms' }} aria-hidden>
            Pro
          </span>
        </h1>
      </div>

      <p className="cp-rise mt-3 text-[11px] font-semibold uppercase tracking-[0.28em] text-slate-400" style={{ animationDelay: '500ms' }}>
        Lead &amp; Field Operations
      </p>

      <svg
        className={`cp-wave ${center ? 'mx-auto' : ''}`}
        viewBox="0 0 240 24"
        width={compact ? 120 : 140}
        height={compact ? 12 : 14}
        fill="none"
        aria-hidden
      >
        <defs>
          <linearGradient id="cpWave" x1="0" x2="1">
            <stop offset="0" stopColor="#818cf8" />
            <stop offset="1" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <path
          d="M2 12 Q 12 0 22 12 T 42 12 T 62 12 T 82 12 T 102 12 T 122 12 T 142 12 T 162 12 T 182 12 T 202 12 T 222 12 T 238 12"
          stroke="url(#cpWave)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>

      <p
        className="cp-rise mt-4 text-[15px] text-slate-300 sm:text-base"
        style={{ animationDelay: '1000ms' }}
      >
        One place for your{' '}
        <span key={i} className="cp-word">
          {WORDS[i]}
        </span>
      </p>
    </div>
  );
}
