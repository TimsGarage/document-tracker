import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ICONS, ICON_VIEW_BOX } from '../src/lib/components/icons';

// Recursively collect .svelte/.ts source files under src/.
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(svelte|ts)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('bundled icons', () => {
  it('has path data for every icon', () => {
    for (const [name, paths] of Object.entries(ICONS)) {
      expect(paths.length, `icon ${name} has no paths`).toBeGreaterThan(0);
      for (const d of paths) expect(d.length, `icon ${name} empty path`).toBeGreaterThan(10);
    }
    expect(ICON_VIEW_BOX).toBe('0 -960 960 960');
  });

  it('covers every icon name referenced in the source', () => {
    const srcDir = join(__dirname, '../src');
    const used = new Set<string>();
    for (const file of sourceFiles(srcDir)) {
      if (file.endsWith('icons.ts') || file.endsWith('Icon.svelte')) continue;
      const text = readFileSync(file, 'utf8');
      // icon="name" (IconButton/ToolButton) and <Icon name="name">
      for (const m of text.matchAll(/icon="([a-z_]+)"/g)) used.add(m[1]);
      for (const m of text.matchAll(/<Icon name="([a-z_]+)"/g)) used.add(m[1]);
      // icon={...} expressions may be ternaries: icon={cond ? "a" : "b"} —
      // every branch literal must exist in ICONS (this gap let
      // dock_to_left/width_full ship missing). Condition literals (e.g.
      // tbMode === 'left') are mode values, not icons — skip those.
      for (const m of text.matchAll(/icon=\{[^}]*\}/g)) {
        for (const s of m[0].matchAll(/[?:]\s*["']([a-z_]+)["']/g)) used.add(s[1]);
        const plain = m[0].match(/^icon=\{\s*["']([a-z_]+)["']\s*\}$/);
        if (plain) used.add(plain[1]);
      }
      // ternary icon names in +page.svelte: 'article' : 'text_fields' : 'picture_as_pdf'
      for (const m of text.matchAll(/'([a-z_]+)'/g)) {
        if (ICONS[m[1]]) used.add(m[1]);
      }
    }
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) {
      expect(ICONS[name], `icon "${name}" used in source but missing from icons.ts`).toBeDefined();
    }
  });
});
