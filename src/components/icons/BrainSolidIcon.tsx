'use client';

import { useId } from 'react';

/**
 * A filled brain, to sit with the solid Heroicons in the sidebar (Heroicons has no brain). Lucide's
 * brain outline, filled, with the centre line and folds cut out so it still reads as a brain at 16px.
 */
export function BrainSolidIcon({ className }: { className?: string }) {
  const mask = useId();
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <mask id={mask}>
          <rect width="24" height="24" fill="white" />
          <g fill="none" stroke="black" strokeWidth="1.4" strokeLinecap="round">
            <path d="M12 5.5V18.5" />
            <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
            <path d="M17.599 6.5a3 3 0 0 0 .399-1.375" />
            <path d="M6.003 5.125A3 3 0 0 0 6.401 6.5" />
            <path d="M3.477 10.896a4 4 0 0 1 .585-.396" />
            <path d="M19.938 10.5a4 4 0 0 1 .585.396" />
            <path d="M6 18a4 4 0 0 1-1.967-.516" />
            <path d="M19.967 17.484A4 4 0 0 1 18 18" />
          </g>
        </mask>
      </defs>
      <g mask={`url(#${mask})`} fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
        <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
      </g>
    </svg>
  );
}
