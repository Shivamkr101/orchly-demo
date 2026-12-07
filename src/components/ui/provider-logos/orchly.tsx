import React from 'react';

/** Our own mark, for rows about Orchly's own data rather than a third party. See ./dataforseo. */
export const OrchlyLogo: React.FC<React.SVGProps<SVGSVGElement>> = ({ className }) => (
  <img src="/Orchly-icon.svg" alt="Orchly" className={`object-contain ${className ?? ''}`.trim()} />
);
