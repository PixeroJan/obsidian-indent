import { App, Editor, MarkdownView, Plugin, PluginSettingTab, Setting } from "obsidian";

interface IndentPluginSettings {
	enabled: boolean;
}

const DEFAULT_SETTINGS: IndentPluginSettings = {
	enabled: true,
};

const LEGACY_MARKERS = new Set(["\u00A0", "\u2009"]); // NBSP, THIN SPACE
const MARKER = "\u200C"; // ZWNJ

function isFenceLine(text: string): boolean {
	return /^\s{0,3}(?:```|~~~)/.test(text);
}

function isMathFenceLine(text: string): boolean {
	return /^\s{0,3}(?:\$\$|\\\[|\\\])\s*$/.test(text);
}

function looksLikeListOrQuote(text: string): boolean {
	return /^(?:[-+*]\s+|\d+[.)]\s+|>\s+)/.test(text);
}

function stripLeadingMarker(text: string): { text: string; hadMarker: boolean } {
	const first = text[0];
	if (!first) return { text, hadMarker: false };
	if (first === MARKER || LEGACY_MARKERS.has(first)) {
		return { text: text.slice(1), hadMarker: true };
	}
	return { text, hadMarker: false };
}

function normalizeIndentedLines(editor: Editor) {
	let insideFence = false;
	let insideMath = false;
	let frontmatterEnd = -1;
	const lineCount = editor.lineCount();

	// Detect YAML frontmatter (must start at line 0)
	if (lineCount > 0 && editor.getLine(0).trim() === '---') {
		for (let i = 1; i < lineCount; i++) {
			if (editor.getLine(i).trim() === '---') {
				frontmatterEnd = i;
				break;
			}
		}
	}

	for (let line = 0; line < lineCount; line++) {
		const original = editor.getLine(line);
		const stripped = stripLeadingMarker(original);
		const text = stripped.text;

		// Skip frontmatter lines entirely
		if (frontmatterEnd > 0 && line <= frontmatterEnd) {
			if (stripped.hadMarker && text !== original) editor.setLine(line, text);
			continue;
		}

		if (isFenceLine(text)) {
			insideFence = !insideFence;
			continue;
		}
		if (isMathFenceLine(text)) {
			insideMath = !insideMath;
			continue;
		}
		if (insideFence || insideMath) continue;

		const match = text.match(/^[\t ]+/);
		const leading = match ? match[0] : "";
		const rest = match ? text.slice(leading.length) : text;
		const hasTab = leading.includes("\t");
		const isListOrQuote = looksLikeListOrQuote(rest);

		if (!text.trim()) {
			if (stripped.hadMarker && text !== original) editor.setLine(line, text);
			continue;
		}

		if (isListOrQuote || isFenceLine(rest)) {
			if (stripped.hadMarker && text !== original) editor.setLine(line, text);
			continue;
		}
		if (!match || (!hasTab && leading.length < 4)) {
			if (stripped.hadMarker && text !== original) editor.setLine(line, text);
			continue;
		}
		const updated = MARKER + leading + rest;
		if (updated !== original) editor.setLine(line, updated);
	}
}

export default class IndentPlugin extends Plugin {
	private settings!: IndentPluginSettings;
	private applying = false;
	private readonly maxNormalizeRetries = 4;
	private readonly normalizeRetryDelayMs = 50;

	async onload() {
		await this.loadSettings();

		this.registerEvent(
			this.app.workspace.on("editor-change", (editor) => {
				if (!this.settings.enabled) return;
				this.normalizeEditorWithRetries(editor);
			})
		);

		this.registerEvent(
			this.app.workspace.on("file-open", () => {
				if (!this.settings.enabled) return;
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view) return;
				this.normalizeEditorWithRetries(view.editor);
			})
		);

		this.registerEvent(
			this.app.workspace.on("active-leaf-change", () => {
				if (!this.settings.enabled) return;
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view) return;
				this.normalizeEditorWithRetries(view.editor);
			})
		);

		this.addCommand({
			id: "clean-zwnj",
			name: "Remove indentation markers (ZWNJ) from current note",
			callback: () => this.cleanZwnjFromActiveEditor(),
		});

		this.addSettingTab(new IndentSettingTab(this.app, this));
	}

	private cleanZwnjFromActiveEditor() {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) return;

		const editor = view.editor;
		const lineCount = editor.lineCount();
		const changes: { line: number; text: string }[] = [];

		for (let line = 0; line < lineCount; line++) {
			const text = editor.getLine(line);
			const first = text[0];
			if (first && (first === MARKER || LEGACY_MARKERS.has(first))) {
				changes.push({ line, text: text.slice(1) });
			}
		}

		if (!changes.length) return;
		for (const change of changes) {
			editor.setLine(change.line, change.text);
		}
	}

	private normalizeEditorWithRetries(editor: Editor, attempt = 0) {
		if (this.applying) return;

		window.setTimeout(() => {
			if (this.applying) return;
			this.applying = true;

			try {
				const lineCount = editor.lineCount();
				if (lineCount === 0 && attempt < this.maxNormalizeRetries) {
					this.applying = false;
					window.setTimeout(
						() => this.normalizeEditorWithRetries(editor, attempt + 1),
						this.normalizeRetryDelayMs
					);
					return;
				}

				// Save cursor so setLine() doesn't clobber it
				const cursor = editor.getCursor();
				const hadMarkerBefore = (() => {
					const first = editor.getLine(cursor.line)?.[0];
					return first === MARKER || (first != null && LEGACY_MARKERS.has(first));
				})();

				normalizeIndentedLines(editor);

				// Restore cursor, adjusting for added/removed marker
				const hasMarkerAfter = editor.getLine(cursor.line)?.[0] === MARKER;
				const delta = (hasMarkerAfter ? 1 : 0) - (hadMarkerBefore ? 1 : 0);
				editor.setCursor({ line: cursor.line, ch: Math.max(0, cursor.ch + delta) });
			} finally {
				this.applying = false;
			}
		}, 0);
	}

	async updateExtension() {
		// No-op. Behavior is handled via editor-change hook.
	}

	getEnabled(): boolean {
		return this.settings.enabled;
	}


	async setEnabled(enabled: boolean) {
		this.settings.enabled = enabled;
		await this.saveSettings();
	}


	async loadSettings() {
		const data = (await this.loadData()) as Partial<IndentPluginSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data ?? {});
	}

	async saveSettings() {
		await this.saveData(this.settings);
		await this.updateExtension();
	}
}

class IndentSettingTab extends PluginSettingTab {
	private plugin: IndentPlugin;

	constructor(app: App, plugin: IndentPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Disable indented code blocks")
			.setDesc(
				"Treat indented lines as normal text instead of code blocks in Live Preview."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.getEnabled())
					.onChange(async (value) => {
						await this.plugin.setEnabled(value);
					})
			);

	}
}
