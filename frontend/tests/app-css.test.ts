import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Regression guard for a real incident: a sed edit replaced the first line of
// a two-line comment in app.css, leaving an orphaned "*/" fragment. The CSS
// parser then swallowed the entire :root block, so every var(--panel) etc.
// resolved to nothing and the app lost all backgrounds — while the build
// still succeeded. These checks catch that class of breakage.
describe('app.css integrity', () => {
  const css = readFileSync(join(__dirname, '../src/app.css'), 'utf8');

  it('has balanced comment markers', () => {
    const opens = (css.match(/\/\*/g) ?? []).length;
    const closes = (css.match(/\*\//g) ?? []).length;
    expect(closes, 'orphaned */ fragment — a comment was cut in half').toBe(opens);
  });

  it('keeps the :root theme variables intact', () => {
    expect(css).toMatch(/:root\s*\{/);
    for (const v of ['--bg', '--panel', '--panel-2', '--border', '--text', '--accent']) {
      expect(css).toContain(`${v}:`);
    }
    // the variables must sit INSIDE the :root block, not after an orphan fragment
    const rootStart = css.indexOf(':root');
    const bgIndex = css.indexOf('--bg:');
    expect(bgIndex).toBeGreaterThan(rootStart);
    expect(css.slice(rootStart, bgIndex)).not.toContain('*/');
  });

  it('uses plain selectors (no Svelte :global() in a global stylesheet)', () => {
    expect(css).not.toContain(':global(');
  });
});
