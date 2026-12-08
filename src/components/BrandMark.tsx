import { BadgeCheck, Crown, Shield } from 'lucide-react';
import type { UserRole } from '../types/coinpoll';

export function CoinPollLogo({
  size = 32,
  showWordmark = true,
  className = '',
}: {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}) {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="coinpollGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8B5CF6" />
            <stop offset="100%" stopColor="#3B82F6" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="18" fill="url(#coinpollGrad)" />
        <circle cx="20" cy="20" r="14" stroke="white" strokeOpacity="0.28" strokeWidth="1.5" />
        <path
          d="M14 20.5L18.2 24.5L26.5 15.5"
          stroke="white"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {showWordmark && (
        <span className="font-display font-bold tracking-tight text-lg text-slate-900 dark:text-white whitespace-nowrap">
          CoinPoll
        </span>
      )}
    </div>
  );
}

export function CoinIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" fill="#8B5CF6" fillOpacity="0.18" stroke="#8B5CF6" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="6.5" stroke="#3B82F6" strokeWidth="1.4" strokeOpacity="0.85" />
      <path d="M12 8.5V15.5M9.5 10.5C9.5 9.67 10.62 9 12 9C13.38 9 14.5 9.67 14.5 10.5C14.5 11.33 13.38 12 12 12C10.62 12 9.5 12.67 9.5 13.5C9.5 14.33 10.62 15 12 15C13.38 15 14.5 14.33 14.5 13.5" stroke="#A78BFA" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

const FRAME_CLASSES: Record<string, string> = {
  frame_violet_prism: 'ring-2 ring-[#8B5CF6] ring-offset-2 ring-offset-white dark:ring-offset-[#151922]',
  frame_emerald_pulse: 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-white dark:ring-offset-[#151922]',
  frame_cobalt_aura: 'ring-2 ring-[#3B82F6] ring-offset-2 ring-offset-white dark:ring-offset-[#151922]',
  frame_royal_gold: 'ring-2 ring-amber-400 ring-offset-2 ring-offset-white dark:ring-offset-[#151922]',
};

export function UserAvatar({
  username,
  avatarUrl,
  frameKey,
  size = 'md',
}: {
  username: string;
  avatarUrl?: string;
  frameKey?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}) {
  const sizeClass = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-14 h-14 text-lg',
    xl: 'w-20 h-20 text-2xl',
  }[size];

  const frameClass = frameKey && FRAME_CLASSES[frameKey] ? FRAME_CLASSES[frameKey] : '';
  const initials = (username || '?').slice(0, 2).toUpperCase();

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={username}
        referrerPolicy="no-referrer"
        className={`${sizeClass} ${frameClass} rounded-full object-cover border border-slate-200 dark:border-slate-700/80 shrink-0 bg-slate-800`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} ${frameClass} rounded-full bg-gradient-to-br from-[#8B5CF6] to-[#3B82F6] text-white font-display font-semibold flex items-center justify-center shrink-0 select-none`}
    >
      {initials}
    </div>
  );
}

export function RoleAndVerifiedBadges({
  role,
  emailVerified,
}: {
  role: UserRole;
  emailVerified?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      {emailVerified && (
        <span title="Verified Account" className="inline-flex items-center text-[#3B82F6]">
          <BadgeCheck className="w-4 h-4" />
        </span>
      )}
      {role === 'OWNER' && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide bg-amber-500/15 text-amber-400 border border-amber-500/30 whitespace-nowrap">
          <Crown className="w-3 h-3" />
          OWNER
        </span>
      )}
      {role === 'SUB_OWNER' && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide bg-[#8B5CF6]/20 text-[#A78BFA] border border-[#8B5CF6]/35 whitespace-nowrap">
          <Shield className="w-3 h-3" />
          SUB-OWNER
        </span>
      )}
    </span>
  );
}
