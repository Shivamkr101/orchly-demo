import React from 'react';
import Image from 'next/image';

export const SanityLogo: React.FC<React.SVGProps<SVGSVGElement>> = (props) => {
  const size = props.width || props.height || 24;
  return (
    <Image
      src="/provider-logos/sanity.png"
      alt="Sanity CMS"
      width={Number(size)}
      height={Number(size)}
      className={props.className}
      style={{ objectFit: 'contain' }}
    />
  );
};
