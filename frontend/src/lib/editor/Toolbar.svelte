<script lang="ts">
	import Icon from "$lib/components/Icon.svelte";
	import IconButton from "$lib/components/IconButton.svelte";
	import ToolButton from "$lib/components/ToolButton.svelte";
	import ToolGroup from "$lib/components/ToolGroup.svelte";
	import ColorInput from "$lib/components/ColorInput.svelte";
	import { undo, deleteSelected } from "./ops";
	import { toggleTbMode, onGripDown } from "./view";
	import { prefs, scheduleSavePrefs } from "$lib/prefs.svelte";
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

	// live preview stroke through the real pipeline (smooth -> width -> taper)
	$effect(() => {
		void prefs.pen.width;
		void prefs.pen.color;
		void prefs.pen.smoothing;
		void prefs.pen.pressure;
		void prefs.pen.taper;
		if (!previewCanvas) return;
		const ctx = previewCanvas.getContext("2d");
		if (!ctx) return;
		const W = previewCanvas.width, H = previewCanvas.height;
		ctx.clearRect(0, 0, W, H);
		ctx.strokeStyle = prefs.pen.color;
		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		const pts: [number, number][] = [];
		const widths: number[] = [];
		let s = smoothInit([10, H / 2], 0);
		for (let i = 0; i <= 60; i++) {
			const t = i / 60;
			const raw: [number, number] = [10 + t * (W - 20), H / 2 + Math.sin(t * Math.PI * 2) * H * 0.3];
			const p = prefs.pen.smoothing > 0 ? smoothStep(s, raw, i * 8, prefs.pen.smoothing) : raw;
			pts.push(p);
			const speed = i === 0 ? 0 : Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) / 0.008;
			widths.push(pointWidth(prefs.pen.width, 0.7, speed, prefs.pen.pressure) * 3);
		}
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

	const setTool = (t: Tool) => {
		store.tool = t;
		showSettings = false; // close the settings popover on tool change
	};
</script>

<div
	class="tb-anchor"
	class:pos-top={store.tbMode === "top"}
	class:pos-left={store.tbMode === "left"}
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
		title="Drag to move the toolbar anywhere; the dock button snaps it top-center / left-middle"
	>
		<Icon name="drag_indicator" size={18} />
	</span>
	<IconButton
		icon={store.tbMode === "left" ? "width_full" : "dock_to_left"}
		title={store.tbMode === "left"
			? "Dock toolbar top-center"
			: "Dock toolbar left-middle"}
		onclick={() => toggleTbMode(store)}
	/>
	<span class="sep"></span>

	<ToolGroup label="Annotation tools">
		<ToolButton
			icon="touch_app"
			active={store.tool === "select"}
			onclick={() => setTool("select")}
			title="Select / delete annotations"
		/>
		<ToolButton
			icon="draw"
			active={store.tool === "pen"}
			onclick={() => setTool("pen")}
			title="Pen (freehand)"
		/>
		<ColorInput bind:value={prefs.pen.color} title="Pen color" />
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
		<ToolButton
			icon="highlight"
			active={store.tool === "highlight"}
			onclick={() => setTool("highlight")}
			title="Highlight — mark text like selecting it to copy"
		/>
		<ColorInput bind:value={store.hlColor} title="Highlight color" />
		<ToolButton
			icon="text_fields"
			active={store.tool === "text"}
			onclick={() => setTool("text")}
			title="Text note (snaps to text)"
		/>
		<ColorInput bind:value={store.textColor} title="Text color" />
		<ToolButton
			icon="ink_eraser"
			active={store.tool === 'eraser'}
			onclick={() => setTool('eraser')}
			title="Eraser — drag over annotations to delete them"
		/>
	</ToolGroup>

	<span class="sep"></span>
	<IconButton
		icon="settings"
		title="Pen settings"
		onclick={() => (showSettings = !showSettings)}
	/>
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
</div>
{#if showSettings}
	<div class="settings-pop" class:below={store.tbMode === 'top'}>
		<label class="row">
			<span>Smoothing</span>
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
		<canvas bind:this={previewCanvas} width="180" height="48" class="preview"></canvas>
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
		background: rgba(23, 26, 33, 0.82);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		border: 1px solid var(--border);
		border-radius: 16px;
		box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5);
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
		top: 62px; /* below the header */
		left: 50%;
		transform: translateX(-50%);
	}

	.tb-anchor.pos-left {
		left: 12px;
		top: 50%;
		transform: translateY(-50%);
	}

	/* the toolbar itself scrolls in left-dock mode; the anchor must keep
	   overflow visible so the settings popover is not clipped */
	.tb-anchor.pos-left .floating-toolbar {
		flex-direction: column;
		align-items: stretch;
		max-width: none;
		max-height: calc(100vh - 150px);
		overflow-y: auto;
		overflow-x: hidden;
		border-radius: 18px;
	}

	.tb-anchor.pos-left :global(.tool-group) {
		flex-direction: column;
		align-items: stretch;
	}

	.tb-anchor.pos-left .sep {
		width: 100%;
		height: 1px;
		margin: 2px 0;
	}

	.dragging {
		box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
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
		background: var(--panel);
		border: 1px solid var(--border);
		border-radius: 12px;
		box-shadow: 0 10px 32px rgba(0, 0, 0, 0.5);
		z-index: 50;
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
		background: #fff;
	}

	.width-preset {
		padding: 6px 7px;
		border-radius: 7px;
		color: var(--muted);
		display: flex;
		align-items: center;
	}

	.width-preset:hover {
		background: rgba(255, 255, 255, 0.06);
		color: var(--text);
	}

	.width-preset.active {
		background: var(--accent);
		color: white;
	}

	.width-dot {
		border-radius: 50%;
		background: currentColor;
		display: block;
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
