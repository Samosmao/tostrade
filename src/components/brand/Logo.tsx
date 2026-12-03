import React from 'react';

/** Tos Trade mark: the bar of a T with three rising chevrons as its stem ("tos" = let's go). */
export function LogoMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="tos-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F6D27A" />
          <stop offset="1" stopColor="#C9922B" />
        </linearGradient>
        <linearGradient id="tos-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1B1F25" />
          <stop offset="1" stopColor="#0B0D10" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill="url(#tos-bg)" />
      <rect x="12" y="13" width="40" height="9" rx="2.5" fill="url(#tos-gold)" />
      <g fill="none" stroke="url(#tos-gold)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M24 36 32 28 40 36" />
        <path d="M24 46 32 38 40 46" opacity=".7" />
        <path d="M24 56 32 48 40 56" opacity=".4" />
      </g>
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark />
      {!compact && (
        <span className="font-display text-[15px] font-semibold tracking-tight text-ink">
          Tos<span className="text-brand"> Trade</span>
        </span>
      )}
    </span>
  );
}
