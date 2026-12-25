import * as React from 'react';
import { cn } from '../utils.js';

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number;
  max?: number;
  indicatorClassName?: string;
}

export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  ({ className, value, max = 100, indicatorClassName, ...props }, ref) => {
    const safeMax = max > 0 ? max : 100;
    const clamped = Math.max(0, Math.min(100, (value / safeMax) * 100));

    return (
      <div
        ref={ref}
        className={cn(
          'relative h-2 w-full overflow-hidden rounded-[2px] bg-zinc-800/90 border border-zinc-700/60',
          className
        )}
        {...props}
      >
        <div
          className={cn(
            'h-full bg-amber-500 transition-all duration-300 ease-out',
            indicatorClassName
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
    );
  }
);
Progress.displayName = 'Progress';
