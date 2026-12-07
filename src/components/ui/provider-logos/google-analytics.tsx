import React from 'react';

// Real Google Analytics mark from /public (the four-color SVG here was actually the
// generic Google "G", not the Analytics icon). Typed as SVGProps for drop-in
// compatibility; only className/size are used in practice.
export const GoogleAnalyticsLogo: React.FC<React.SVGProps<SVGSVGElement>> = ({ className, width, height }) => (
  <img
    src="/provider-logos/google-analytics.webp"
    alt="Google Analytics"
    className={className as string | undefined}
    style={width || height ? { width: width as number, height: height as number } : undefined}
  />
);
