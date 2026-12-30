<script lang="ts">
  import Icon from '$lib/components/Icon.svelte';
  import IconButton from '$lib/components/IconButton.svelte';
  import ToolButton from '$lib/components/ToolButton.svelte';
  import ToolGroup from '$lib/components/ToolGroup.svelte';
  import ColorInput from '$lib/components/ColorInput.svelte';
  import { undo, deleteSelected } from './ops';
  import { toggleTbMode, onGripDown } from './view';
  import { prefs, scheduleSavePrefs } from '$lib/prefs.svelte';
  import PenSettingsPopover from './PenSettingsPopover.svelte';
  import { editorPrefsApplied } from './applyPrefs';
  import type { EditorStore } from './store.svelte';
  import type { Tool } from './types';

  let { store }: { store: EditorStore } = $props();

  let showSettings = $state(false);

  /** Eraser radius presets in PDF points — scales like the pen widths. */
  const ERASER_SIZES = [
    { size: 4, dot: 5 },
    { size: 8, dot: 8 },
    { size: 14, dot: 12 },
    { size: 24, dot: 16 }
  ];

  /** Quick pen colors shown as swatches (custom colors via the color input). */
  const PEN_SWATCHES = ['#1c1917', '#3b82f6', '#22c55e', '#fde047'];

  const setTool = (t: Tool) => {
    store.tool = t;
    showSettings = false; // close the settings popover on tool change
  };

  // Persist the active tool + highlight/text colors per user (server-side,
  // via the shared prefs blob). Only writes on actual change so the
  // apply-on-load direction cannot ping-pong.
  $effect(() => {
    // Read the reactive state BEFORE the guard: an early return would record
    // zero dependencies and the effect would never re-run (write-back dead).
    const tool = store.tool;
    const hl = store.hlColor;
    const tc = store.textColor;
    if (!editorPrefsApplied()) return; // don't clobber server prefs before they are applied
    if (
      prefs.editor.tool !== tool ||
      prefs.editor.hlColor !== hl ||
      prefs.editor.textColor !== tc
    ) {
      prefs.editor = { tool, hlColor: hl, textColor: tc };
      scheduleSavePrefs();
    }
  });
</script>

<div
  class="tb-anchor"
  class:pos-top={store.tbMode === 'top'}
  class:pos-left={store.tbMode === 'left'}
  class:pos-bottom={store.tbMode === 'bottom'}
  class:pos-custom={store.tbMode === 'custom'}
  class:dragging={store.tbDragging}
  style={store.tbMode === 'custom' ? `left:${store.tbX}px;top:${store.tbY}px` : null}
>
  <div class="floating-toolbar">
    <span
      class="grip"
      onpointerdown={(e) => onGripDown(store, e)}
      title="Drag to move the toolbar anywhere; the dock button cycles top / left / bottom"
    >
      <Icon name="drag_indicator" size={18} />
    </span>
    <IconButton
      icon={store.tbMode === 'left'
        ? 'dock_to_bottom'
        : store.tbMode === 'bottom' || store.tbMode === 'custom'
          ? 'width_full'
          : 'dock_to_left'}
      title={store.tbMode === 'left'
        ? 'Dock toolbar bottom-center'
        : store.tbMode === 'bottom' || store.tbMode === 'custom'
          ? 'Dock toolbar top-center'
          : 'Dock toolbar left-middle'}
      onclick={() => toggleTbMode(store)}
    />
    <span class="sep"></span>

    <ToolGroup label="Annotation tools">
      <!-- Order: most-used drawing tools first, select (a mode) last.
		     Pen leads because freehand annotation is the primary action. -->
      <ToolButton
        icon="draw"
        active={store.tool === 'pen'}
        onclick={() => setTool('pen')}
        title="Pen (freehand)"
        large
      />
      <ToolButton
        icon="highlight"
        active={store.tool === 'highlight'}
        onclick={() => setTool('highlight')}
        title="Highlight — mark text like selecting it to copy"
        large
      />
      <ToolButton
        icon="text_fields"
        active={store.tool === 'text'}
        onclick={() => setTool('text')}
        title="Text note (snaps to text)"
        large
      />
      <ToolButton
        icon="ink_eraser"
        active={store.tool === 'eraser'}
        onclick={() => setTool('eraser')}
        title="Eraser — drag over annotations to delete them"
        large
      />
      <ToolButton
        icon="touch_app"
        active={store.tool === 'select'}
        onclick={() => setTool('select')}
        title="Select / delete annotations"
        large
      />
    </ToolGroup>

    <!-- Contextual controls for the active tool: keeps the row compact -->
    {#if store.tool === 'pen'}
      {#each PEN_SWATCHES as c (c)}
        <button
          class="swatch"
          class:active={prefs.pen.color === c}
          style:background={c}
          onclick={() => (prefs.pen.color = c)}
          title="Pen color {c}"
          aria-label="Pen color {c}"
        ></button>
      {/each}
      <ColorInput bind:value={prefs.pen.color} title="Custom pen color" />
    {:else if store.tool === 'highlight'}
      <ColorInput bind:value={store.hlColor} title="Highlight color" />
    {:else if store.tool === 'text'}
      <ColorInput bind:value={store.textColor} title="Text color" />
    {:else if store.tool === 'eraser'}
      {#each ERASER_SIZES as z (z.size)}
        <button
          class="width-preset"
          class:active={prefs.eraserSize === z.size}
          onclick={() => (prefs.eraserSize = z.size)}
          title="Eraser size {z.size}pt"
        >
          <span class="width-dot" style:width="{z.dot}px" style:height="{z.dot}px"></span>
        </button>
      {/each}
    {/if}

    <span class="sep"></span>
    <!-- Actions cluster with the tools; settings (rarely used) goes last. -->
    <IconButton
      icon="undo"
      title="Undo (Ctrl+Z / two-finger double-tap)"
      disabled={store.history.length === 0}
      onclick={() => undo(store)}
    />
    {#if store.selected}
      <IconButton
        icon="delete"
        danger
        title="Delete annotation (Del)"
        onclick={() => deleteSelected(store)}
      />
    {/if}
    <IconButton
      icon="settings"
      title="Pen settings"
      onclick={() => (showSettings = !showSettings)}
    />
    {#if store.tbDragging}
      <span class="moving-pill">
        <Icon name="drag_indicator" size={13} /> Moving toolbar
      </span>
    {/if}
  </div>
  {#if showSettings}
    <PenSettingsPopover below={store.tbMode === 'top'} />
  {/if}
</div>

<style>
  .tb-anchor {
    position: fixed;
    z-index: 40;
  }

  .floating-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    background: color-mix(in srgb, var(--panel-3) 92%, transparent);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    box-shadow: var(--shadow-lg);
    max-width: calc(100vw - 20px);
    flex-wrap: nowrap; /* always one row; scrolls horizontally if needed */
    overflow-x: auto;
    scrollbar-width: none;
    user-select: none;
  }

  .floating-toolbar::-webkit-scrollbar {
    display: none;
  }

  .tb-anchor.pos-top {
    top: 76px; /* clears the 67px header, including iPad safe-area padding */
    left: 50%;
    transform: translateX(-50%);
  }

  .tb-anchor.pos-left {
    left: 12px;
    top: 50%;
    transform: translateY(-50%);
  }

  .tb-anchor.pos-bottom {
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
  }

  .moving-pill {
    position: absolute;
    top: calc(100% + 6px);
    left: 12px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 6px;
    background: var(--accent);
    color: var(--on-accent);
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 600;
    white-space: nowrap;
    pointer-events: none;
  }

  /* the toolbar itself scrolls in left-dock mode; the anchor must keep
	   overflow visible so the settings popover is not clipped */
  .tb-anchor.pos-left .floating-toolbar {
    flex-direction: column;
    align-items: center; /* center icons/swatches instead of stretching them left */
    max-width: none;
    max-height: calc(100vh - 150px);
    overflow-y: auto;
    overflow-x: hidden;
    border-radius: 18px;
  }

  .tb-anchor.pos-left :global(.tool-group) {
    flex-direction: column;
    align-items: center;
  }

  /* stretched column children default to flex-start — center their contents */
  .tb-anchor.pos-left :global(.tool-btn),
  .tb-anchor.pos-left :global(.icon-btn),
  .tb-anchor.pos-left .width-preset,
  .tb-anchor.pos-left .swatch {
    justify-content: center;
  }

  .tb-anchor.pos-left .sep {
    width: 100%;
    height: 1px;
    margin: 2px 0;
  }

  .dragging {
    box-shadow: var(--shadow-pop);
    opacity: 0.95;
  }

  .grip {
    cursor: grab;
    color: var(--muted);
    display: flex;
    padding: 2px;
    touch-action: none;
  }

  .grip:hover {
    color: var(--text);
  }

  .sep {
    width: 1px;
    height: 24px;
    background: var(--border);
    margin: 0 2px;
  }

  /* docked at the top of the screen: open downward, not off-screen */
  .swatch {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid var(--panel-3);
    outline: 1px solid var(--border-strong);
    flex-shrink: 0;
  }

  .swatch.active {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  @media (max-width: 640px) {
    .floating-toolbar {
      gap: 4px;
      padding: 6px 8px;
      border-radius: 14px;
    }

    .sep {
      height: 20px;
    }
  }
</style>
