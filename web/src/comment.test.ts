// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parts } from './comment';

describe('parts', () => {
  it('cuts a comment at each diagram, and reads its source as text', () => {
    const html =
      '<p>The states:</p><pre class="md-diagram"><code>graph LR\n  A --&gt; B</code></pre>' +
      '<p>Then:</p><ul><li>a vote</li></ul>';

    expect(parts(html)).toEqual([
      { kind: 'html', html: '<p>The states:</p>' },
      { kind: 'diagram', source: 'graph LR\n  A --> B' },
      { kind: 'html', html: '<p>Then:</p><ul><li>a vote</li></ul>' },
    ]);
  });

  it('keeps a comment with no diagram whole', () => {
    expect(parts('<p>Once per term.</p><pre class="md-code"><code>int a;</code></pre>')).toEqual([
      { kind: 'html', html: '<p>Once per term.</p><pre class="md-code"><code>int a;</code></pre>' },
    ]);
  });

  it('passes each part of HTML through DOMPurify', () => {
    const cut = parts(
      '<img src="x" onerror="window.ran = 1"><pre class="md-diagram"><code>graph LR</code></pre>',
    );

    expect(cut).toEqual([
      { kind: 'html', html: '<img src="x">' },
      { kind: 'diagram', source: 'graph LR' },
    ]);
  });
});
