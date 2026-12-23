import type { MouseEvent } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMessages } from '@/contexts/LocaleContext';
import UI from '@/components/ui/ui.messages';

/**
 * Rendered Markdown styled with design-system tokens (the app does not ship
 * `@tailwindcss/typography`, so `prose` has no CSS).
 *
 * Two webview-specific behaviors:
 *   • Links never navigate the app window (there is no Back button); they go
 *     through `onOpenLink`, usually `sdk.openExternal`.
 *   • Remote images are blocked by the CSP (`img-src 'self' data: blob:`),
 *     so they render as a chip that opens the image in the browser.
 */
export interface MarkdownViewProps {
  children: string;
  /** Opens an http(s)/mailto URL outside the app. Without it, links are inert. */
  onOpenLink?: (url: string) => void;
  /** Translated chip label for remote images without alt text. */
  remoteImageLabel?: string;
  className?: string;
}

const EXTERNAL = /^(https?:|mailto:)/i;
const INLINE_IMAGE = /^(data:|blob:)/i;

export function MarkdownView({ children, onOpenLink, remoteImageLabel, className }: MarkdownViewProps) {
  const ui = useMessages(UI);
  remoteImageLabel ??= ui('remoteImage');
  const openLink = (href: string | undefined) => (e: MouseEvent) => {
    e.preventDefault();
    if (href && EXTERNAL.test(href)) onOpenLink?.(href);
  };

  const components: Components = {
    h1: ({ children: c, ...p }) => <h1 className="mb-3 mt-5 border-b border-line pb-1.5 text-xl font-semibold first:mt-0" {...strip(p)}>{c}</h1>,
    h2: ({ children: c, ...p }) => <h2 className="mb-2.5 mt-5 border-b border-line pb-1 text-lg font-semibold first:mt-0" {...strip(p)}>{c}</h2>,
    h3: ({ children: c, ...p }) => <h3 className="mb-2 mt-4 text-base font-semibold first:mt-0" {...strip(p)}>{c}</h3>,
    h4: ({ children: c, ...p }) => <h4 className="mb-2 mt-4 text-sm font-semibold first:mt-0" {...strip(p)}>{c}</h4>,
    h5: ({ children: c, ...p }) => <h5 className="mb-2 mt-3 text-sm font-semibold text-fg-mute first:mt-0" {...strip(p)}>{c}</h5>,
    h6: ({ children: c, ...p }) => <h6 className="mb-2 mt-3 text-xs font-semibold uppercase tracking-wide text-fg-mute first:mt-0" {...strip(p)}>{c}</h6>,
    p: (p) => <p className="my-2.5 leading-relaxed" {...strip(p)} />,
    ul: (p) => <ul className="my-2.5 list-disc space-y-1 pl-6 marker:text-fg-mute" {...strip(p)} />,
    ol: (p) => <ol className="my-2.5 list-decimal space-y-1 pl-6 marker:text-fg-mute" {...strip(p)} />,
    li: ({ className: c, ...p }) => (
      // GFM task list item: the checkbox replaces the bullet.
      <li className={cn('leading-relaxed', c?.includes('task-list-item') && '-ml-6 list-none')} {...strip(p)} />
    ),
    input: (p) => (
      <input {...strip(p)} disabled className="mr-1.5 translate-y-px accent-acc" />
    ),
    blockquote: (p) => <blockquote className="my-3 border-l-2 border-acc/50 pl-3 text-fg-mute" {...strip(p)} />,
    hr: () => <hr className="my-5 border-line" />,
    a: ({ href, children: c }) => (
      <a
        href={href}
        onClick={openLink(href)}
        title={href}
        className="text-acc underline decoration-acc/40 underline-offset-2 hover:decoration-acc"
      >
        {c}
      </a>
    ),
    img: ({ src, alt }) => {
      const url = typeof src === 'string' ? src : '';
      if (INLINE_IMAGE.test(url)) return <img src={url} alt={alt ?? ''} className="my-2 max-w-full rounded-sm" />;
      return (
        <a
          href={url}
          onClick={openLink(url)}
          title={url}
          className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-sunk px-2 py-0.5 text-xs text-fg-mute hover:text-fg"
        >
          <ImageOff className="h-3.5 w-3.5 shrink-0" />
          {alt || remoteImageLabel}
        </a>
      );
    },
    code: ({ className: c, children: code, ...p }) => {
      // Fenced blocks have a `language-*` class; inline code does not.
      const block = /language-/.test(c ?? '') || String(code).includes('\n');
      return block ? (
        <code className={cn('font-mono text-xs', c)} {...strip(p)}>{code}</code>
      ) : (
        <code className="rounded-xs bg-sunk px-1 py-0.5 font-mono text-[0.9em]" {...strip(p)}>{code}</code>
      );
    },
    pre: (p) => <pre className="my-3 overflow-x-auto rounded-sm border border-line bg-sunk p-3 leading-relaxed" {...strip(p)} />,
    table: (p) => (
      <div className="my-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm" {...strip(p)} />
      </div>
    ),
    th: (p) => <th className="border border-line bg-sunk px-2.5 py-1.5 font-semibold" {...strip(p)} />,
    td: (p) => <td className="border border-line px-2.5 py-1.5 align-top" {...strip(p)} />,
    del: (p) => <del className="text-fg-mute" {...strip(p)} />,
  };

  return (
    <div className={cn('text-sm text-fg [overflow-wrap:anywhere]', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** react-markdown passes the AST `node`; keep it off the DOM. */
function strip<T extends { node?: unknown }>(props: T): Omit<T, 'node'> {
  const { node: _node, ...rest } = props;
  void _node;
  return rest;
}
