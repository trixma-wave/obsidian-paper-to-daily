import { moment, normalizePath, Notice, Platform, Plugin, TFile } from "obsidian";
import { ensureFolder, getOrCreateDailyNote } from "./daily";
import { archiveCopy, fileExtensionFor, PreparedImage, prepareImage } from "./image";
import { CorrectionInput, correctWithAnthropic, correctWithOpenAiCompatible } from "./llm";
import { insertUnderHeading, lineOfLastOccurrence, renderEntry } from "./markdown";
import { azureRead, OcrPage } from "./ocr";
import { ReviewModal } from "./review-modal";
import { DEFAULT_SETTINGS, PaperToDailySettings, SETTINGS_VERSION } from "./settings";
import { PaperToDailySettingTab } from "./settings-tab";

export default class PaperToDailyPlugin extends Plugin {
	settings!: PaperToDailySettings;
	private busy = false;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.addRibbonIcon("camera", "Nota cartacea → daily note", () => this.pickImages(true));

		this.addCommand({
			id: "capture-photo",
			name: "Scatta foto di una nota cartacea",
			callback: () => this.pickImages(true),
		});
		this.addCommand({
			id: "import-images",
			name: "Importa foto di note cartacee (galleria/file, anche più pagine)",
			callback: () => this.pickImages(false),
		});

		this.addSettingTab(new PaperToDailySettingTab(this.app, this));
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Partial<PaperToDailySettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
		// v2 (1.0.2): opening the daily note after insert became the default; turn it on once for existing installs.
		if (saved && (saved.settingsVersion ?? 1) < 2) {
			this.settings.openDailyAfter = true;
			this.settings.settingsVersion = SETTINGS_VERSION;
			await this.saveData(this.settings);
		}
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private secret(name: string): string {
		if (!name) return "";
		return this.app.secretStorage.getSecret(name) ?? "";
	}

	/**
	 * Must run synchronously inside the user gesture (ribbon/command), otherwise
	 * iOS refuses to open the camera.
	 */
	private pickImages(useCamera: boolean): void {
		if (this.busy) {
			new Notice("Paper to Daily: elaborazione già in corso…");
			return;
		}
		const input = document.body.createEl("input", {
			attr: { type: "file", accept: "image/*" },
			cls: "p2d-hidden-input",
		});
		if (useCamera && Platform.isMobile) input.setAttribute("capture", "environment");
		if (!useCamera) input.multiple = true;

		const cleanup = () => input.remove();
		input.addEventListener("change", () => {
			const files = Array.from(input.files ?? []);
			cleanup();
			if (files.length) void this.process(files);
		});
		input.addEventListener("cancel", cleanup);
		input.click();
	}

	private checkConfig(): string | null {
		const s = this.settings;
		if (!s.azureEndpoint) return "configura l'endpoint Azure Document Intelligence";
		if (!this.secret(s.azureKeySecret)) return "configura la chiave Azure nel Portachiavi";
		if (s.llmProvider === "anthropic" && !this.secret(s.anthropicKeySecret))
			return "configura la chiave Anthropic (o scegli \"Nessuno\" come provider LLM)";
		if (s.llmProvider === "openai" && (!s.openaiBaseUrl || !s.openaiModel))
			return "configura base URL e modello del provider OpenAI-compatibile";
		return null;
	}

	private async correct(pages: OcrPage[], images: PreparedImage[]): Promise<string> {
		const s = this.settings;
		const input: CorrectionInput = {
			pages,
			images: s.sendImageToLlm ? images : null,
			glossary: s.glossary,
			extraInstructions: s.extraInstructions,
			highlightUncertain: s.highlightUncertain,
		};
		if (s.llmProvider === "anthropic") {
			return correctWithAnthropic(this.secret(s.anthropicKeySecret), s.anthropicModel, input);
		}
		return correctWithOpenAiCompatible(s.openaiBaseUrl, this.secret(s.openaiKeySecret), s.openaiModel, input);
	}

	private async process(files: File[]): Promise<void> {
		const problem = this.checkConfig();
		if (problem) {
			new Notice(`Paper to Daily: ${problem} (Impostazioni → Paper to Daily).`, 8000);
			return;
		}

		this.busy = true;
		const s = this.settings;
		const status = new Notice("📷 Preparo l'immagine…", 0);
		const images: PreparedImage[] = [];
		try {
			for (const f of files) images.push(await prepareImage(f, s.maxImageSide, s.jpegQuality));

			const pages: OcrPage[] = [];
			for (let i = 0; i < images.length; i++) {
				status.setMessage(images.length > 1 ? `🔎 OCR pagina ${i + 1}/${images.length}…` : "🔎 OCR in corso…");
				pages.push(
					await azureRead(s.azureEndpoint, this.secret(s.azureKeySecret), images[i], {
						locale: s.ocrLocale,
						lowConfidenceThreshold: s.lowConfidenceThreshold,
					}),
				);
			}
			const rawOcr = pages.map((p) => p.text).join("\n\n").trim();

			const llmCanReadImage = s.llmProvider !== "none" && s.sendImageToLlm;
			if (!rawOcr && !llmCanReadImage) {
				status.hide();
				new Notice("Paper to Daily: nessun testo riconosciuto nella foto.", 6000);
				return;
			}

			let corrected = rawOcr;
			let llmError: string | undefined;
			const llmUsed = s.llmProvider !== "none";
			if (llmUsed) {
				status.setMessage("✨ Correzione con LLM…");
				try {
					corrected = await this.correct(pages, images);
				} catch (e) {
					llmError = e instanceof Error ? e.message : String(e);
					console.error("[paper-to-daily] LLM error", e);
					if (!s.showPreview) new Notice(`Correzione LLM fallita, inserisco l'OCR grezzo: ${llmError}`, 8000);
				}
			}
			status.hide();

			if (!corrected.trim()) {
				new Notice("Paper to Daily: nessun testo riconosciuto nella foto.", 6000);
				return;
			}

			let finalText: string | null = corrected;
			if (s.showPreview) {
				finalText = await new ReviewModal(this.app, { corrected, rawOcr, images, llmUsed, llmError }).waitForResult();
				if (finalText === null) {
					new Notice("Paper to Daily: annullato.");
					return;
				}
			}

			const daily = await getOrCreateDailyNote(this.app, s);
			const embeds = s.saveImage ? await this.saveImages(images, daily) : [];
			const now = moment();
			const entry = renderEntry(s.entryTemplate, {
				text: finalText.trim(),
				time: now.format("HH:mm"),
				date: now.format("YYYY-MM-DD"),
				image: embeds.join("\n"),
			});
			const updated = await this.app.vault.process(daily, (content) => insertUnderHeading(content, s.heading, entry));

			new Notice(`✅ Aggiunto a ${daily.basename}`);
			if (s.openDailyAfter) {
				const line = lineOfLastOccurrence(updated, entry);
				await this.app.workspace
					.getLeaf(false)
					.openFile(daily, line >= 0 ? { eState: { line } } : undefined);
			}
		} catch (e) {
			status.hide();
			const msg = e instanceof Error ? e.message : String(e);
			console.error("[paper-to-daily]", e);
			new Notice(`Paper to Daily: ${msg}`, 10000);
		} finally {
			images.forEach((im) => im.revoke());
			this.busy = false;
		}
	}

	/** Plugin folder if set (created if missing, name made unique), otherwise Obsidian's attachment location. */
	private async photoPath(filename: string, daily: TFile): Promise<string> {
		const folder = this.settings.photoFolder.trim();
		if (!folder) return normalizePath(await this.app.fileManager.getAvailablePathForAttachment(filename, daily.path));
		await ensureFolder(this.app, normalizePath(folder));
		const dot = filename.lastIndexOf(".");
		const base = filename.slice(0, dot);
		const ext = filename.slice(dot);
		let candidate = normalizePath(`${folder}/${filename}`);
		for (let n = 1; this.app.vault.getAbstractFileByPath(candidate); n++) {
			candidate = normalizePath(`${folder}/${base} ${n}${ext}`);
		}
		return candidate;
	}

	private async saveImages(images: PreparedImage[], daily: TFile): Promise<string[]> {
		const stamp = moment().format("YYYYMMDD-HHmmss");
		const out: string[] = [];
		for (let i = 0; i < images.length; i++) {
			const im = await archiveCopy(images[i], this.settings.archiveMaxSide, this.settings.archiveQuality);
			const suffix = images.length > 1 ? `-p${i + 1}` : "";
			const filename = `carta-${stamp}${suffix}.${fileExtensionFor(im.mime)}`;
			const path = await this.photoPath(filename, daily);
			if (path.includes("/")) await ensureFolder(this.app, path.slice(0, path.lastIndexOf("/")));
			const file = await this.app.vault.createBinary(path, im.data);
			const link = this.app.metadataCache.fileToLinktext(file, daily.path, false);
			const w = this.settings.imageEmbedWidth;
			out.push(w > 0 ? `![[${link}|${w}]]` : `![[${link}]]`);
		}
		return out;
	}
}
