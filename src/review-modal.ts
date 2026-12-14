import { App, Modal, Setting } from "obsidian";
import { PreparedImage } from "./image";

export interface ReviewData {
	corrected: string;
	rawOcr: string;
	images: PreparedImage[];
	llmUsed: boolean;
	llmError?: string;
}

/** Lets the user check/edit the transcription before it lands in the daily note. */
export class ReviewModal extends Modal {
	private result: string | null = null;
	private resolver: ((v: string | null) => void) | null = null;
	private textarea!: HTMLTextAreaElement;

	constructor(app: App, private data: ReviewData) {
		super(app);
	}

	waitForResult(): Promise<string | null> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { contentEl } = this;
		this.modalEl.addClass("p2d-modal");
		this.setTitle("Verifica la trascrizione");

		if (this.data.llmError) {
			contentEl.createDiv({
				cls: "p2d-warning",
				text: `Correzione LLM non riuscita (${this.data.llmError}). Mostro il testo OCR grezzo.`,
			});
		} else if (!this.data.llmUsed) {
			contentEl.createDiv({ cls: "p2d-hint", text: "LLM disattivato: testo OCR grezzo." });
		}

		const thumbs = contentEl.createDiv({ cls: "p2d-thumbs" });
		for (const im of this.data.images) {
			const img = thumbs.createEl("img", { attr: { src: im.objectUrl, alt: "Foto della pagina" } });
			img.addEventListener("click", () => img.toggleClass("p2d-zoom", !img.hasClass("p2d-zoom")));
		}

		this.textarea = contentEl.createEl("textarea", { cls: "p2d-text" });
		this.textarea.value = this.data.corrected;
		this.textarea.rows = 12;

		if (this.data.llmUsed && this.data.rawOcr.trim()) {
			const details = contentEl.createEl("details", { cls: "p2d-raw" });
			details.createEl("summary", { text: "Testo OCR grezzo" });
			details.createEl("pre", { text: this.data.rawOcr });
		}

		new Setting(contentEl)
			.addButton((b) =>
				b.setButtonText("Annulla").onClick(() => {
					this.result = null;
					this.close();
				}),
			)
			.addButton((b) =>
				b
					.setButtonText("Aggiungi alla daily note")
					.setCta()
					.onClick(() => {
						this.result = this.textarea.value;
						this.close();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
		this.resolver?.(this.result);
		this.resolver = null;
	}
}
