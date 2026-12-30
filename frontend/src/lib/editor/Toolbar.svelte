<script lang="ts">
	import Icon from "$lib/components/Icon.svelte";
	import IconButton from "$lib/components/IconButton.svelte";
	import ToolButton from "$lib/components/ToolButton.svelte";
	import ToolGroup from "$lib/components/ToolGroup.svelte";
	import ColorInput from "$lib/components/ColorInput.svelte";
	import { undo, deleteSelected } from "./ops";
	import { toggleTbMode, onGripDown } from "./view";
	import { prefs, scheduleSavePrefs, defaultPrefs } from "$lib/prefs.svelte";
	import { editorPrefsApplied } from "./applyPrefs";
	import { smoothInit, smoothStep, pointWidth, taperWidths } from "./smoothing";
	import type { EditorStore } from "./store.svelte";
	import type { Tool } from "./types";

	let { store }: { store: EditorStore } = $props();

	let showSettings = $state(false);
	let previewCanvas: HTMLCanvasElement;

	// close the settings popover on any outside click
	$effect(() => {
		if (!showSettings) return;
		const close = (e: PointerEvent) => {
			if (!(e.target as HTMLElement).closest('.tb-anchor')) showSettings = false;
		};
		window.addEventListener('pointerdown', close);
		return () => window.removeEventListener('pointerdown', close);
	});

	// persist any pen-pref change (debounced inside scheduleSavePrefs)
	$effect(() => {
		void prefs.pen.width;
		void prefs.pen.color;
		void prefs.pen.smoothing;
		void prefs.pen.pressure;
		void prefs.pen.taper;
		scheduleSavePrefs();
	});

	// live preview stroke through the real pipeline (smooth -> width -> taper),
	// with the raw input drawn dashed underneath for comparison
	$effect(() => {
		void prefs.pen.width;
		void prefs.pen.color;
		void prefs.pen.smoothing;
		void prefs.pen.pressure;
		void prefs.pen.taper;
		void prefs.pen.tip;
		if (!previewCanvas) return;
		const ctx = previewCanvas.getContext("2d");
		if (!ctx) return;
		const W = previewCanvas.width, H = previewCanvas.height;
		ctx.clearRect(0, 0, W, H);
		const rawPts: [number, number][] = [];
		const pts: [number, number][] = [];
		const widths: number[] = [];
		let s = smoothInit([10, H / 2], 0);
		for (let i = 0; i <= 60; i++) {
			const t = i / 60;
			const raw: [number, number] = [10 + t * (W - 20), H / 2 + Math.sin(t * Math.PI * 2) * H * 0.3];
			rawPts.push(raw);
			const p = prefs.pen.smoothing > 0 ? smoothStep(s, raw, i * 8, prefs.pen.smoothing) : raw;
			pts.push(p);
			const speed = i === 0 ? 0 : Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) / 0.008;
			widths.push(pointWidth(prefs.pen.width, 0.7, speed, prefs.pen.pressure, prefs.pen.tip) * 3);
		}
		// raw input, dashed
		ctx.strokeStyle = "rgba(128, 128, 128, 0.45)";
		ctx.lineWidth = 1.5;
		ctx.setLineDash([3, 3]);
		ctx.beginPath();
		rawPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
		ctx.stroke();
		ctx.setLineDash([]);
		// smoothed stroke through the real width/taper pipeline
		ctx.strokeStyle = prefs.pen.color;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		const tw = taperWidths(widths, prefs.pen.taper);
		for (let i = 1; i < pts.length; i++) {
			ctx.beginPath();
			ctx.lineWidth = Math.max(0.5, (tw[i - 1] + tw[i]) / 2);
			ctx.moveTo(pts[i - 1][0], pts[i - 1][1]);
			ctx.lineTo(pts[i][0], pts[i][1]);
			ctx.stroke();
		}
	});

	const PEN_WIDTHS = [
		{ w: 0.5, dot: 4 },
		{ w: 1, dot: 6 },
		{ w: 2, dot: 9 },
		{ w: 3, dot: 12 },
	];

	/** Eraser radius presets in PDF points — scales like the pen widths. */
	const ERASER_SIZES = [
		{ size: 4, dot: 5 },
		{ size: 8, dot: 8 },
		{ size: 14, dot: 12 },
		{ size: 24, dot: 16 },
	];

	/** Quick pen colors shown as swatches (custom colors via the color input). */
	const PEN_SWATCHES = ['#1c1917', '#3b82f6', '#22c55e', '#fde047'];

	const PEN_TIPS = [
		{ id: 'fountain', label: 'Fountain' },
		{ id: 'ballpoint', label: 'Ballpoint' },
		{ id: 'brush', label: 'Brush' }
	] as const;

	const resetPenPrefs = () => {
		prefs.pen = { ...defaultPrefs().pen };
	};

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
		if (prefs.editor.tool !== tool || prefs.editor.hlColor !== hl || prefs.editor.textColor !== tc) {
			prefs.editor = { tool, hlColor: hl, textColor: tc };
			scheduleSavePrefs();
		}
	});
</script>

<div
	class="tb-anchor"
	class:pos-top={store.tbMode === "top"}
	class:pos-left={store.tbMode === "left"}
	class:pos-bottom={store.tbMode === "bottom"}
	class:pos-custom={store.tbMode === "custom"}
	class:dragging={store.tbDragging}
	style={store.tbMode === "custom"
		? `left:${store.tbX}px;top:${store.tbY}px`
		: null}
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
		icon={store.tbMode === "left"
			? "dock_to_bottom"
			: store.tbMode === "bottom" || store.tbMode === "custom"
				? "width_full"
				: "dock_to_left"}
		title={store.tbMode === "left"
			? "Dock toolbar bottom-center"
			: store.tbMode === "bottom" || store.tbMode === "custom"
				? "Dock toolbar top-center"
				: "Dock toolbar left-middle"}
		onclick={() => toggleTbMode(store)}
	/>
	<span class="sep"></span>

	<ToolGroup label="Annotation tools">
		<!-- Order: most-used drawing tools first, select (a mode) last.
		     Pen leads because freehand annotation is the primary action. -->
		<ToolButton
			icon="draw"
			active={store.tool === "pen"}
			onclick={() => setTool("pen")}
			title="Pen (freehand)"
			large
		/>
		<ToolButton
			icon="highlight"
			active={store.tool === "highlight"}
			onclick={() => setTool("highlight")}
			title="Highlight — mark text like selecting it to copy"
			large
		/>
		<ToolButton
			icon="text_fields"
			active={store.tool === "text"}
			onclick={() => setTool("text")}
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
			active={store.tool === "select"}
			onclick={() => setTool("select")}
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
				<span
					class="width-dot"
					style:width="{z.dot}px"
					style:height="{z.dot}px"
				></span>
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
	<div class="settings-pop" class:below={store.tbMode === 'top'}>
		<div class="pop-header">
			<span class="pop-title">Pen &amp; Smoothing</span>
			<button class="reset-btn" onclick={resetPenPrefs} title="Restore default pen settings">Reset</button>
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
					<span
						class="width-dot"
						style:width="{p.dot}px"
						style:height="{p.dot}px"
					></span>
				</button>
			{/each}
			<span class="row-value">{prefs.pen.width}pt</span>
		</div>

		<label class="row">
			<span>Smoothing</span>
			<span class="row-value">{Math.round(prefs.pen.smoothing * 100)}%</span>
			<input
				type="range" min="0" max="1" step="0.05"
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
			<span class="preview-label">Stroke preview · {Math.round(prefs.pen.smoothing * 100)}% smooth</span>
			<canvas bind:this={previewCanvas} width="280" height="56" class="preview"></canvas>
		</div>
	</div>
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

	/* in left-dock mode the popover opens to the right of the toolbar,
	   not above it (which would run off the top of the screen) */
	.tb-anchor.pos-left .settings-pop {
		bottom: auto;
		top: 0;
		left: calc(100% + 10px);
		transform: none;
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

	.width-preset {
		padding: 6px 7px;
		border-radius: 7px;
		color: var(--muted);
		display: flex;
		align-items: center;
	}

	.width-preset:hover {
		background: var(--panel-4);
		color: var(--text);
	}

	.width-preset.active {
		background: var(--accent);
		color: var(--on-accent);
	}

	.width-dot {
		border-radius: 50%;
		background: currentColor;
		display: block;
	}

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
