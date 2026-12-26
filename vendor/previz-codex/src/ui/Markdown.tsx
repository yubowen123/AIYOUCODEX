/** An agent's reply, drawn from its Markdown: see markdown.ts for what is read. */
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { parseMarkdown } from './markdown.ts';
import type { Block, Span } from './markdown.ts';

function spans(list: Span[]): ReactNode[] {
  return list.map((span, index) => {
    switch (span.kind) {
      case 'text':
        return span.text;
      case 'break':
        return <br key={index} />;
      case 'strong':
        return (
          <strong key={index} className="font-semibold text-white">
            {spans(span.spans)}
          </strong>
        );
      case 'em':
        return <em key={index}>{spans(span.spans)}</em>;
      case 'code':
        return (
          <code key={index} className="rounded-[5px] bg-white/10 px-1 py-px font-mono text-[12.5px]">
            {span.text}
          </code>
        );
      case 'link':
        return (
          <a key={index} href={span.href} target="_blank" rel="noreferrer noopener" className="text-accent underline-offset-2 hover:underline">
            {spans(span.spans)}
          </a>
        );
    }
  });
}

const HEADINGS = { 1: 'text-[16px] leading-6', 2: 'text-[15px] leading-6', 3: 'text-[14px] leading-[22px]', 4: 'text-[14px] leading-[22px]' } as const;

function blocks(list: Block[]): ReactNode[] {
  return list.map((block, index) => {
    switch (block.kind) {
      case 'paragraph':
        return <p key={index}>{spans(block.spans)}</p>;
      case 'heading':
        return (
          <p key={index} role="heading" aria-level={block.level} className={`font-semibold text-white ${HEADINGS[block.level]}`}>
            {spans(block.spans)}
          </p>
        );
      case 'list': {
        const items = block.items.map((item, at) => (
          <li key={at} className="pl-0.5 marker:text-white/45">
            <div className="flex flex-col gap-1">{blocks(item)}</div>
          </li>
        ));
        return block.ordered ? (
          <ol key={index} start={block.start} className="flex list-decimal flex-col gap-1 pl-5">
            {items}
          </ol>
        ) : (
          <ul key={index} className="flex list-disc flex-col gap-1 pl-5">
            {items}
          </ul>
        );
      }
      case 'quote':
        return (
          <blockquote key={index} className="flex flex-col gap-2 border-l-2 border-white/20 pl-3 text-white/65">
            {blocks(block.blocks)}
          </blockquote>
        );
      case 'code':
        return (
          <pre key={index} className="thin-scroll overflow-x-auto rounded-xl bg-white/6 px-3 py-2.5 font-mono text-[12.5px] leading-5 text-white/85">
            <code>{block.text}</code>
          </pre>
        );
      case 'rule':
        return <hr key={index} className="border-white/10" />;
    }
  });
}

export function Markdown({ text }: { text: string }) {
  const parsed = useMemo(() => parseMarkdown(text), [text]);
  return <div className="flex min-w-0 flex-col gap-2 text-[14px] leading-[22px] text-white/90 [overflow-wrap:anywhere]">{blocks(parsed)}</div>;
}
