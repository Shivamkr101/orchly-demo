import React from 'react';

/** DeepSeek's mark. A 128px raster; sized by whatever control it sits in. See ./dataforseo. */
export const DeepSeekLogo: React.FC<React.SVGProps<SVGSVGElement>> = ({ className }) => (
  <img src="/provider-logos/deepseek.png" alt="DeepSeek" className={`object-contain ${className ?? ''}`.trim()} />
);
