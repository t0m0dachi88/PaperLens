import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils.ts';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'subtle' | 'success';
}

export function Badge({ className, variant = 'subtle', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium',
        variant === 'default' && 'bg-zinc-900 text-white',
        variant === 'subtle' && 'bg-zinc-100 text-zinc-700',
        variant === 'success' && 'bg-emerald-50 text-emerald-700 border border-emerald-200/80',
        className,
      )}
      {...props}
    />
  );
}
