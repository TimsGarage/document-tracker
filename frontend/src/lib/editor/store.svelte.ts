import type { OpMap } from "$lib/sync";
import type { PageView, PdfDoc } from "$lib/pdf/pdf";
import type { DocumentDto } from "$lib/types";
import type { HistoryEntry } from "$lib/history";
import type { SyncStatus } from "$lib/sync";
import type { Drawing, EditorInternal, TbMode, TextDraft, Tool } from "./types";

/**
 * Central editor state. Reactive fields use $state; internals live in `int`
 * (plain, non-reactive). Action modules (document/ops/view/pointer) operate
 * on this store.
 */
export class EditorStore {
	// document / rendering
	doc = $state<DocumentDto | null>(null);
	pdf = $state<PdfDoc | null>(null);
	pages = $state<PageView[]>([]);
	zoom = $state(1.4);
	renderedZoom = $state(1.4); // zoom baked into the page views
	cssScale = $derived(
		this.renderedZoom > 0 ? this.zoom / this.renderedZoom : 1,
	);
	error = $state("");
	scrollEl = $state<HTMLElement | undefined>(undefined);

	// tools
	tool = $state<Tool>("pen");
	penColor = $state("#8b25eb");
	penWidth = $state(1);
	hlColor = $state("#946ff7cc");
	textColor = $state("#111827");

	// annotations / sync
	ops = $state<OpMap>(new Map());
	presence = $state(1);
	status = $state<SyncStatus>("connecting");
	selected = $state<string | null>(null);
	history = $state<HistoryEntry[]>([]);

	// in-progress interaction
	drawing = $state<Drawing | null>(null);
	hover = $state<{ page: number; x: number; y: number } | null>(null);
	textDraft = $state<TextDraft | null>(null);
	strokeId: string | null = null;
	multiClickOp: { id: string; x: number; y: number } | null = null;

	// page tracking
	currentPage = $state(1);
	pageInput = $state(1);

	// floating toolbar position
	tbMode = $state<TbMode>("top");
	tbX = $state(0);
	tbY = $state(0);
	tbDragging = $state(false);

	int: EditorInternal = {
		canvases: {},
		pageEls: {},
		sync: null,
		renderSeq: 0,
		activePointers: new Map(),
		panLast: null,
		gestureStartDist: 0,
		gestureStartZoom: 1,
		zoomAnchored: false,
		pinchAnchor: null,
		fingerPanId: null,
		clickCount: 0,
		lastClickAt: 0,
		lastClickPos: null,
		lastStrokeSent: 0,
		zoomTimer: undefined,
		viewSaveTimer: undefined,
		maxScrollTop: 0,
		scrollRaf: false,
		erasing: false
	};

	constructor(readonly docId: number) {}
}
