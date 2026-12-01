// The parts of a comment: HTML, and the diagrams that the page draws.
//
// The server writes a `mermaid` fence at the top level of a comment as a
// `pre.md-diagram` that holds the escaped source, since it cannot run
// Mermaid.

import { clean } from '@/html';

export type Part = { kind: 'html'; html: string } | { kind: 'diagram'; source: string };

/** The HTML of a comment of the server, cut at its diagrams. */
export function parts(html: string): Part[] {
  // The content of a template is inert: nothing in it loads or runs.
  const template = document.createElement('template');
  template.innerHTML = html;

  const out: Part[] = [];
  let pending = document.createElement('div');
  const flush = () => {
    if (pending.innerHTML.trim()) {
      // Cleaned after the cut, so the page shows the string that DOMPurify wrote.
      out.push({ kind: 'html', html: clean(pending.innerHTML) });
    }
    pending = document.createElement('div');
  };
  for (const node of Array.from(template.content.childNodes)) {
    if (node instanceof HTMLPreElement && node.classList.contains('md-diagram')) {
      flush();
      out.push({ kind: 'diagram', source: node.textContent ?? '' });
    } else {
      pending.append(node);
    }
  }
  flush();
  return out;
}
