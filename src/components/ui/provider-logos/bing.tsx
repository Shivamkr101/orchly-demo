import * as React from 'react';

// Microsoft Bing logo mark.
export const BingLogo: React.FC<React.SVGProps<SVGSVGElement>> = (props) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" {...props}>
    <defs>
      <linearGradient id="bingA" x1="9" y1="7" x2="23" y2="26" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#37bdff" />
        <stop offset="1" stopColor="#26c6da" />
      </linearGradient>
      <linearGradient id="bingB" x1="20" y1="14" x2="20" y2="29" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1b9de2" />
        <stop offset="1" stopColor="#0c6ac9" />
      </linearGradient>
    </defs>
    <path d="M8 3l6 2.1v14.7l7.2-4.1-2.7-1.2-2-5 8.1 2.9v5.2L14 27 8 24.5z" fill="url(#bingB)" />
    <path d="M8 3l6 2.1v14.7l-6 3.4z" fill="url(#bingA)" />
  </svg>
);
