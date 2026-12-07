import React from 'react';

/*
 * A markdown link renderer that embeds YouTube, Vimeo, Loom and Wistia links as 16:9 players and
 * renders every other link as an ordinary external link.
 */
interface MarkdownVideoLinkProps {
  href?: string;
  children?: React.ReactNode;
}

const PROVIDERS: { re: RegExp; group: number; title: string; embed: (id: string) => string; allow?: string }[] = [
  {
    // Covers watch?v=, youtu.be/, /embed/ and /v/ forms.
    re: /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/,
    group: 1,
    title: 'YouTube video',
    embed: (id) => `https://www.youtube-nocookie.com/embed/${id}`,
    allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
  },
  {
    re: /vimeo\.com\/(?:channels\/|groups\/([^/]*)\/videos\/|album\/(\d+)\/video\/|)(\d+)(?:$|\/|\?)/,
    group: 3,
    title: 'Vimeo video',
    embed: (id) => `https://player.vimeo.com/video/${id}`,
    allow: 'autoplay; fullscreen; picture-in-picture',
  },
  {
    re: /loom\.com\/share\/([a-zA-Z0-9]+)/,
    group: 1,
    title: 'Loom video',
    embed: (id) => `https://www.loom.com/embed/${id}`,
  },
  {
    re: /wistia\.com\/medias\/([a-zA-Z0-9]+)/,
    group: 1,
    title: 'Wistia video',
    embed: (id) => `https://fast.wistia.net/embed/iframe/${id}`,
    allow: 'autoplay; fullscreen',
  },
];

export const MarkdownVideoLink: React.FC<MarkdownVideoLinkProps> = ({ href, children }) => {
  if (!href) {
    return <a>{children}</a>;
  }

  for (const p of PROVIDERS) {
    const id = href.match(p.re)?.[p.group];
    if (!id) continue;
    return (
      <div className="my-4 aspect-video w-full overflow-hidden rounded-xl">
        <iframe
          className="size-full"
          src={p.embed(id)}
          title={p.title}
          frameBorder="0"
          allow={p.allow}
          allowFullScreen
        />
      </div>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-interactive underline decoration-border-emphasis underline-offset-2 hover:decoration-current"
    >
      {children}
    </a>
  );
};
