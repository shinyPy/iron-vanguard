import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../utils.js';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm text-xs font-bold uppercase tracking-wider transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70 disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        default:
          'bg-amber-500 text-zinc-950 hover:bg-amber-400 active:bg-amber-600 shadow-[0_0_20px_rgba(245,158,11,0.25)] border border-amber-400/80',
        secondary:
          'bg-zinc-800/90 text-zinc-100 hover:bg-zinc-700/90 border border-zinc-700/80',
        outline:
          'bg-zinc-950/70 text-zinc-200 border border-zinc-700 hover:border-amber-500/70 hover:text-amber-300 hover:bg-zinc-900/90',
        ghost:
          'bg-transparent text-zinc-300 hover:bg-zinc-800/80 hover:text-zinc-100',
        destructive:
          'bg-red-600/90 text-zinc-50 hover:bg-red-500 border border-red-500/70',
        accent:
          'bg-sky-500/90 text-zinc-950 hover:bg-sky-400 border border-sky-400/80 shadow-[0_0_18px_rgba(56,189,248,0.22)]',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-8 px-3 text-[11px]',
        lg: 'h-12 px-6 text-sm',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
);
Button.displayName = 'Button';

export { buttonVariants };
