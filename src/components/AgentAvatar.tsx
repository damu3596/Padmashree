import { useState } from 'react';

interface AgentAvatarProps {
  name: string;
  avatarUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<AgentAvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

export function AgentAvatar({ name, avatarUrl, size = 'md' }: AgentAvatarProps) {
  const [hasError, setHasError] = useState(false);

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'VA';

  const sizeClass = SIZE_CLASSES[size];

  if (avatarUrl && !hasError) {
    return (
      <img
        src={avatarUrl}
        alt={`Studio portrait of ${name}`}
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className={`${sizeClass} rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${sizeClass} rounded-lg bg-slate-900 text-white font-semibold flex items-center justify-center shrink-0 tracking-tight border border-slate-800`}
    >
      {initials}
    </div>
  );
}
