import React from 'react';
import { cn } from '@/lib/utils';

// ── Shared loading / empty states (review A-F34) ────────────────────────────
// One look for the same states everywhere, so a loading screen on one page
// does not look different from the same state on another page.
//   LoadingSpinner — the centred blue spinner used by the auth screens
//                     (App.tsx) and route fallbacks.
//   LoadingSkeleton — pulsing bars for list-shaped content (e.g. the
//                     Recent Activity dropdown).
//   EmptyState — centred icon + message for "nothing here yet" lists.
// Behaviour is unchanged — these only render, they never fetch or decide.

// The centred spinner. `fullScreen` is for the App.tsx auth/route screens
// (dark full-page background, same as before); without it, it is just the
// spinner + text, centred in whatever container it sits in.
export const LoadingSpinner: React.FC<{
  message?: string;
  fullScreen?: boolean;
  className?: string;
}> = ({ message = 'Loading...', fullScreen = false, className }) => (
  <div
    className={cn(
      'flex items-center justify-center',
      fullScreen && 'min-h-screen bg-slate-900',
      className,
    )}
  >
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      <p className="text-slate-400 text-sm">{message}</p>
    </div>
  </div>
);

// Pulsing bars, one per `rows`. Pass the same sizing classes the old
// hand-rolled bars used (e.g. "h-14 rounded-xl") so the look is identical.
export const LoadingSkeleton: React.FC<{
  rows?: number;
  barClassName?: string;
  className?: string;
}> = ({ rows = 3, barClassName = 'h-14 rounded-xl', className }) => (
  <div className={cn('space-y-2', className)}>
    {[...Array(rows)].map((_, i) => (
      <div key={i} className={cn('bg-slate-100 animate-pulse', barClassName)} />
    ))}
  </div>
);

// Centred "nothing here" block. `icon` is the lucide icon node to show
// (same size/colour as the old hand-rolled blocks); `title` is the message.
export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  className?: string;
  /** Override the title styling when a page's old empty text differed
      (e.g. Announcements used text-base text-slate-500). */
  titleClassName?: string;
}> = ({ icon, title, description, className, titleClassName }) => (
  <div className={cn('text-center py-8', className)}>
    {icon}
    <p className={cn('text-slate-400 text-sm', titleClassName)}>{title}</p>
    {description ? <p className="text-slate-400 text-xs mt-1">{description}</p> : null}
  </div>
);
