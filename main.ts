import { App, Editor, MarkdownView, Plugin, PluginSettingTab, Setting } from "obsidian";

interface IndentPluginSettings {
	enabled: boolean;
}

const DEFAULT_SETTINGS: IndentPluginSettings = {
	enabled: true,
};

const ZWNJ = "\u200C";

function isFenceLine(text: string): boolean {
	return /^\s{0,3}(?:```|~~~)/.test(text);
}

function looksLikeListOrQuote(text: string): boolean {
	return /^(?:[-+*]\s+|\d+[.)]\s+|>\s+)/.test(text);
}

type LineState = { skip: boolean };

function normalizeIndentedLines(editor: Editor) {
	let insideFence = false;
	editor.processLines<LineState>(
		(_, text) => {
			if (isFenceLine(text)) {
				insideFence = !insideFence;
				return { skip: true };
			}
			return { skip: insideFence };
		},
		(line, text, state) => {
			if (!state || state.skip) return;
			if (text.startsWith(ZWNJ)) return;

			const match = text.match(/^[\t ]+/);
			if (!match) return;
			const leading = match[0];
			const rest = text.slice(leading.length);
			const hasTab = leading.includes("\t");
			if (!hasTab && leading.length < 4) return;
			if (isFenceLine(rest) || looksLikeListOrQuote(rest)) return;

			return {
				from: { line, ch: 0 },
				to: { line, ch: leading.length },
				text: ZWNJ + leading,
			};
		}
	);
}

export default class IndentPlugin extends Plugin {
	private settings!: IndentPluginSettings;
	private applying = false;

	async onload() {
		await this.loadSettings();

		this.registerEvent(
			this.app.workspace.on("editor-change", (editor) => {
				if (!this.settings.enabled) return;
				if (this.applying) return;

				this.applying = true;
				try {
					normalizeIndentedLines(editor);
				} finally {
					setTimeout(() => {
						this.applying = false;
					}, 0);
				}
			})
		);

		this.addCommand({
			id: "indent-clean-zwnj",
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
			if (text.startsWith(ZWNJ)) {
				changes.push({ line, text: text.slice(1) });
			}
		}

		if (!changes.length) return;
		for (const change of changes) {
			editor.setLine(change.line, change.text);
		}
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
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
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
