<script lang="ts">
  import { prefs, defaultPrefs } from '$lib/prefs.svelte';
  import { smoothInit, smoothStep, pointWidth, taperWidths } from './smoothing';

  /** Docked at the top of the screen: the popover opens downward. */
  let { below = false }: { below?: boolean } = $props();

  const PEN_WIDTHS = [
    { w: 0.5, dot: 4 },
    { w: 1, dot: 6 },
    { w: 2, dot: 9 },
    { w: 3, dot: 12 }
  ];

  const PEN_TIPS = [
    { id: 'fountain', label: 'Fountain' },
    { id: 'ballpoint', label: 'Ballpoint' },
    { id: 'brush', label: 'Brush' }
  ] as const;

  const resetPenPrefs = () => {
    prefs.pen = { ...defaultPrefs().pen };
  };

  let previewCanvas: HTMLCanvasElement;

  // Live preview stroke through the real pipeline (smooth -> width -> taper),
  // with the raw input drawn dashed underneath for comparison.
  $effect(() => {
    void prefs.pen.width;
    void prefs.pen.color;
    void prefs.pen.smoothing;
    void prefs.pen.pressure;
    void prefs.pen.taper;
    void prefs.pen.tip;
    if (!previewCanvas) return;
    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;
    const W = previewCanvas.width,
      H = previewCanvas.height;
    ctx.clearRect(0, 0, W, H);
    const rawPts: [number, number][] = [];
    const pts: [number, number][] = [];
    const widths: number[] = [];
    let s = smoothInit([10, H / 2], 0);
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      const raw: [number, number] = [
        10 + t * (W - 20),
        H / 2 + Math.sin(t * Math.PI * 2) * H * 0.3
      ];
      rawPts.push(raw);
      const p = prefs.pen.smoothing > 0 ? smoothStep(s, raw, i * 8, prefs.pen.smoothing) : raw;
      pts.push(p);
      const speed = i === 0 ? 0 : Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) / 0.008;
      widths.push(pointWidth(prefs.pen.width, 0.7, speed, prefs.pen.pressure, prefs.pen.tip) * 3);
    }
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    rawPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = prefs.pen.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const tw = taperWidths(widths, prefs.pen.taper);
    for (let i = 1; i < pts.length; i++) {
      ctx.beginPath();
      ctx.lineWidth = Math.max(0.5, (tw[i - 1] + tw[i]) / 2);
      ctx.moveTo(pts[i - 1][0], pts[i - 1][1]);
      ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
  });
</script>

<div class="settings-pop" class:below>
  <div class="pop-header">
    <span class="pop-title">Pen &amp; Smoothing</span>
    <button class="reset-btn" onclick={resetPenPrefs} title="Restore default pen settings">
      Reset
    </button>
  </div>

  <div class="tip-picker" role="group" aria-label="Pen tip">
    {#each PEN_TIPS as t (t.id)}
      <button
        class="tip-btn"
        class:active={prefs.pen.tip === t.id}
        onclick={() => (prefs.pen.tip = t.id)}
      >
        {t.label}
      </button>
    {/each}
  </div>

  <div class="width-row" role="group" aria-label="Pen width">
    <span class="row-label">Width</span>
    {#each PEN_WIDTHS as p (p.w)}
      <button
        class="width-preset"
        class:active={prefs.pen.width === p.w}
        onclick={() => (prefs.pen.width = p.w)}
        title="Pen width {p.w}pt"
      >
        <span class="width-dot" style:width="{p.dot}px" style:height="{p.dot}px"></span>
      </button>
    {/each}
    <span class="row-value">{prefs.pen.width}pt</span>
  </div>

  <label class="row">
    <span>Smoothing</span>
    <span class="row-value">{Math.round(prefs.pen.smoothing * 100)}%</span>
    <input
      type="range"
      min="0"
      max="1"
      step="0.05"
      value={prefs.pen.smoothing}
      oninput={(e) => (prefs.pen.smoothing = Number(e.currentTarget.value))}
    />
  </label>
  <label class="row">
    <span>Pressure</span>
    <input type="checkbox" bind:checked={prefs.pen.pressure} />
  </label>
  <label class="row">
    <span>Soft ends</span>
    <input type="checkbox" bind:checked={prefs.pen.taper} />
  </label>
  <div class="preview-wrap">
    <span class="preview-label">
      Stroke preview · {Math.round(prefs.pen.smoothing * 100)}% smooth
    </span>
    <canvas bind:this={previewCanvas} width="280" height="56" class="preview"></canvas>
  </div>
</div>

<style>
  .settings-pop {
    position: absolute;
    bottom: calc(100% + 10px);
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100vw - 20px);
    max-height: 60vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--panel-3);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-pop);
    z-index: 50;
    width: 300px;
  }

  /* docked at the top of the screen: open downward, not off-screen */
  .settings-pop.below {
    bottom: auto;
    top: calc(100% + 10px);
  }

  /* in left-dock mode the popover opens to the right of the toolbar */
  :global(.tb-anchor.pos-left) .settings-pop {
    bottom: auto;
    top: 0;
    left: calc(100% + 10px);
    transform: none;
  }

  :global(.tb-anchor.pos-left) .width-preset {
    justify-content: center;
  }

  .settings-pop .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    color: var(--text);
  }

  .settings-pop .preview {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--paper);
    width: 100%;
    height: auto;
  }

  .pop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid var(--border);
    padding-bottom: 8px;
  }

  .pop-title {
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 14px;
  }

  .reset-btn {
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
    padding: 4px 10px;
    border-radius: 6px;
  }

  .reset-btn:hover {
    background: var(--panel-4);
    color: var(--text);
  }

  .tip-picker {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 4px;
  }

  .tip-btn {
    min-height: 36px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }

  .tip-btn:hover {
    background: var(--panel-4);
    color: var(--text);
  }

  .tip-btn.active {
    background: var(--panel-3);
    color: var(--text);
    font-weight: 600;
    border: 1px solid var(--border-strong);
  }

  .width-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .row-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    margin-right: auto;
  }

  .row-value {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--accent-2);
    font-variant-numeric: tabular-nums;
  }

  .settings-pop .row input[type='range'] {
    flex: 1;
    accent-color: var(--accent);
  }

  .preview-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .preview-label {
    font-family: var(--font-mono);
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
  }
</style>
