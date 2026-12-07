import React from 'react';

/**
 * DataForSEO's mark. A raster image rather than an SVG, unlike most of its neighbours here.
 *
 * Nothing but `object-contain` and whatever the caller passes. No inline size: an inline style
 * beats every utility class, so the control it sits in could not size it. Controls size their own
 * icons, images included (see button.tsx and menu-styles.ts).
 */
export const DataForSEOLogo: React.FC<React.SVGProps<SVGSVGElement>> = ({ className }) => (
  <img src="/provider-logos/dataforseo.png" alt="DataForSEO" className={`object-contain ${className ?? ''}`.trim()} />
);
