import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../utils.js';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider transition-colors',
  {
    variants: {
      variant: {
        default: 'border-amber-500/60 bg-amber-500/15 text-amber-300',
        secondary: 'border-zinc-700 bg-zinc-800/90 text-zinc-300',
        outline: 'border-zinc-700 bg-transparent text-zinc-300',
        destructive: 'border-red-500/60 bg-red-500/15 text-red-300',
        success: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300',
        accent: 'border-sky-500/60 bg-sky-500/15 text-sky-300',
        warning: 'border-orange-500/60 bg-orange-500/15 text-orange-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { badgeVariants };
