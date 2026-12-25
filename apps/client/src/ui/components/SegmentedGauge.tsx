import React from 'react';
import { cn } from '../utils.js';

export interface SegmentedGaugeProps {
  value: number;
  max: number;
  segments?: number;
  activeColorClass?: string;
  heightClass?: string;
  className?: string;
}

export const SegmentedGauge: React.FC<SegmentedGaugeProps> = ({
  value,
  max,
  segments = 16,
  activeColorClass = 'bg-[#ff6b1a]',
  heightClass = 'h-2',
  className,
}) => {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const litCount = Math.round(ratio * segments);

  return (
    <div className={cn('flex items-center gap-[2px] w-full', className)}>
      {Array.from({ length: segments }).map((_, idx) => {
        const isLit = idx < litCount;
        return (
          <div
            key={idx}
            className={cn(
              'flex-1 transition-colors duration-200',
              heightClass,
              isLit ? activeColorClass : 'bg-slate-800/80'
            )}
          />
        );
      })}
    </div>
  );
};
