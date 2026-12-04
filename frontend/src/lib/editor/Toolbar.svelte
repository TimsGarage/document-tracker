<script lang="ts">
	import Icon from "$lib/components/Icon.svelte";
	import IconButton from "$lib/components/IconButton.svelte";
	import ToolButton from "$lib/components/ToolButton.svelte";
	import ToolGroup from "$lib/components/ToolGroup.svelte";
	import ColorInput from "$lib/components/ColorInput.svelte";
	import { undo, deleteSelected } from "./ops";
	import { toggleTbMode, onGripDown } from "./view";
	import type { EditorStore } from "./store.svelte";
	import type { Tool } from "./types";

	let { store }: { store: EditorStore } = $props();

	const PEN_WIDTHS = [
		{ w: 0.5, dot: 4 },
		{ w: 1, dot: 6 },
		{ w: 2, dot: 9 },
		{ w: 3, dot: 12 },
	];

	const setTool = (t: Tool) => (store.tool = t);
</script>

<div
	class="floating-toolbar"
	class:pos-top={store.tbMode === "top"}
	class:pos-left={store.tbMode === "left"}
	class:pos-custom={store.tbMode === "custom"}
	class:dragging={store.tbDragging}
	style={store.tbMode === "custom"
		? `left:${store.tbX}px;top:${store.tbY}px`
		: null}
>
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
		<ColorInput bind:value={store.penColor} title="Pen color" />
		{#each PEN_WIDTHS as p (p.w)}
			<button
				class="width-preset"
				class:active={store.penWidth === p.w}
				onclick={() => (store.penWidth = p.w)}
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

<style>
	.floating-toolbar {
		position: fixed;
		z-index: 40;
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

	.pos-top {
		top: 62px; /* below the header */
		left: 50%;
		transform: translateX(-50%);
	}

	.pos-left {
		left: 12px;
		top: 50%;
		transform: translateY(-50%);
		flex-direction: column;
		align-items: stretch;
		max-width: none;
		max-height: calc(100vh - 150px);
		overflow-y: auto;
		overflow-x: hidden;
		border-radius: 18px;
	}

	.pos-left :global(.tool-group) {
		flex-direction: column;
		align-items: stretch;
	}

	.pos-left .sep {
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
