import { App, PluginSettingTab, SecretComponent, Setting } from "obsidian";
import type PaperToDailyPlugin from "./main";
import { getDailyConfig } from "./daily";
import { LlmProvider } from "./settings";

type SecretKey = "azureKeySecret" | "anthropicKeySecret" | "openaiKeySecret";

export class PaperToDailySettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: PaperToDailyPlugin) {
		super(app, plugin);
	}

	private secretSetting(container: HTMLElement, name: string, desc: string, key: SecretKey): void {
		new Setting(container)
			.setName(name)
			.setDesc(desc)
			.addComponent((el) =>
				new SecretComponent(this.app, el).setValue(this.plugin.settings[key]).onChange(async (v) => {
					this.plugin.settings[key] = v ?? "";
					await this.plugin.saveSettings();
				}),
			);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		// ── OCR ───────────────────────────────────────────────
		new Setting(containerEl).setName("OCR — Azure Document Intelligence").setHeading();

		new Setting(containerEl)
			.setName("Endpoint")
			.setDesc("Es. https://<risorsa>.cognitiveservices.azure.com — modello prebuilt-read, API 2024-11-30.")
			.addText((t) =>
				t
					.setPlaceholder("https://<risorsa>.cognitiveservices.azure.com")
					.setValue(s.azureEndpoint)
					.onChange(async (v) => {
						s.azureEndpoint = v.trim();
						await this.plugin.saveSettings();
					}),
			);

		this.secretSetting(
			containerEl,
			"Chiave Azure",
			"Salvata nel Portachiavi di Obsidian (per dispositivo, non sincronizzata).",
			"azureKeySecret",
		);

		new Setting(containerEl)
			.setName("Lingua (opzionale)")
			.setDesc("Suggerimento per l'OCR, es. \"it\". Vuoto = rilevamento automatico (consigliato se mescoli lingue).")
			.addText((t) =>
				t.setValue(s.ocrLocale).onChange(async (v) => {
					s.ocrLocale = v.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Soglia di confidenza")
			.setDesc("Le parole OCR sotto questa confidenza vengono segnalate all'LLM come dubbie.")
			.addSlider((sl) =>
				sl
					.setLimits(0.5, 0.95, 0.05)
					.setValue(s.lowConfidenceThreshold)
					.setDynamicTooltip()
					.onChange(async (v) => {
						s.lowConfidenceThreshold = v;
						await this.plugin.saveSettings();
					}),
			);

		// ── LLM ───────────────────────────────────────────────
		new Setting(containerEl).setName("Correzione con LLM").setHeading();

		new Setting(containerEl).setName("Provider").addDropdown((d) =>
			d
				.addOptions({
					anthropic: "Anthropic (Claude)",
					openai: "OpenAI-compatibile (Azure OpenAI / Foundry v1, OpenAI, Ollama…)",
					none: "Nessuno (solo OCR)",
				})
				.setValue(s.llmProvider)
				.onChange(async (v) => {
					s.llmProvider = v as LlmProvider;
					await this.plugin.saveSettings();
					this.display();
				}),
		);

		if (s.llmProvider === "anthropic") {
			new Setting(containerEl)
				.setName("Modello")
				.setDesc("Es. claude-sonnet-5-5 (qualità) o claude-haiku-5-5 (più veloce ed economico).")
				.addText((t) =>
					t.setValue(s.anthropicModel).onChange(async (v) => {
						s.anthropicModel = v.trim();
						await this.plugin.saveSettings();
					}),
				);
			this.secretSetting(containerEl, "Chiave Anthropic", "Salvata nel Portachiavi di Obsidian.", "anthropicKeySecret");
		}

		if (s.llmProvider === "openai") {
			new Setting(containerEl)
				.setName("Base URL")
				.setDesc("Azure: https://<risorsa>.openai.azure.com/openai/v1 — OpenAI: https://api.openai.com/v1 — Ollama: http://localhost:11434/v1")
				.addText((t) =>
					t.setValue(s.openaiBaseUrl).onChange(async (v) => {
						s.openaiBaseUrl = v.trim();
						await this.plugin.saveSettings();
					}),
				);
			new Setting(containerEl)
				.setName("Modello / deployment")
				.setDesc("Su Azure è il nome del deployment. Deve supportare le immagini se l'opzione foto è attiva.")
				.addText((t) =>
					t.setValue(s.openaiModel).onChange(async (v) => {
						s.openaiModel = v.trim();
						await this.plugin.saveSettings();
					}),
				);
			this.secretSetting(containerEl, "Chiave API", "Salvata nel Portachiavi di Obsidian. Vuota per server locali.", "openaiKeySecret");
		}

		if (s.llmProvider !== "none") {
			new Setting(containerEl)
				.setName("Invia anche la foto all'LLM")
				.setDesc("L'LLM confronta il testo OCR con l'immagine: correzioni molto migliori, costo un po' più alto.")
				.addToggle((tg) =>
					tg.setValue(s.sendImageToLlm).onChange(async (v) => {
						s.sendImageToLlm = v;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("Evidenzia le parole incerte")
				.setDesc("Le parole che l'LLM non riesce a decifrare con sicurezza vengono marcate come ==parola==.")
				.addToggle((tg) =>
					tg.setValue(s.highlightUncertain).onChange(async (v) => {
						s.highlightUncertain = v;
						await this.plugin.saveSettings();
					}),
				);

			new Setting(containerEl)
				.setName("Glossario")
				.setDesc("Nomi propri, sigle e termini che scrivi spesso (uno per riga o separati da virgola).")
				.addTextArea((ta) => {
					ta.setPlaceholder("ALTEN\nFoundry\nHARA\n…").setValue(s.glossary).onChange(async (v) => {
						s.glossary = v;
						await this.plugin.saveSettings();
					});
					ta.inputEl.rows = 4;
				});

			new Setting(containerEl)
				.setName("Istruzioni aggiuntive")
				.setDesc("Opzionale. Es.: \"Le righe che iniziano con * sono task\".")
				.addTextArea((ta) => {
					ta.setValue(s.extraInstructions).onChange(async (v) => {
						s.extraInstructions = v;
						await this.plugin.saveSettings();
					});
					ta.inputEl.rows = 3;
				});
		}

		// ── Output ────────────────────────────────────────────
		new Setting(containerEl).setName("Daily note").setHeading();

		const cfg = getDailyConfig(this.app, s);
		const srcLabel =
			cfg.source === "periodic-notes"
				? "Periodic Notes"
				: cfg.source === "daily-notes"
					? "plugin core Note giornaliere"
					: "impostazioni qui sotto (nessun plugin daily attivo)";
		containerEl.createDiv({
			cls: "setting-item-description p2d-daily-info",
			text: `Daily note risolta da: ${srcLabel} → cartella "${cfg.folder || "/"}", formato "${cfg.format}".`,
		});

		new Setting(containerEl)
			.setName("Intestazione")
			.setDesc("Le note vengono aggiunte in fondo a questa sezione (creata se manca). Vuota = in fondo alla nota.")
			.addText((t) =>
				t.setValue(s.heading).onChange(async (v) => {
					s.heading = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Formato della voce")
			.setDesc("Segnaposto: {{text}}, {{time}}, {{date}}, {{image}}.")
			.addTextArea((ta) => {
				ta.setValue(s.entryTemplate).onChange(async (v) => {
					s.entryTemplate = v;
					await this.plugin.saveSettings();
				});
				ta.inputEl.rows = 4;
			});

		new Setting(containerEl)
			.setName("Salva la foto nel vault")
			.setDesc("Salvata nella cartella allegati configurata in Obsidian e incorporata con {{image}}.")
			.addToggle((tg) =>
				tg.setValue(s.saveImage).onChange(async (v) => {
					s.saveImage = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Cartella delle foto")
			.setDesc("Dove salvare le foto, es. 0000-00/Foto carta (creata se manca). Vuota = cartella allegati di Obsidian.")
			.addText((t) =>
				t
					.setPlaceholder("cartella allegati di Obsidian")
					.setValue(s.photoFolder)
					.onChange(async (v) => {
						s.photoFolder = v.trim().replace(/^\/+|\/+$/g, "");
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Dimensione della foto salvata")
			.setDesc("L'OCR e l'LLM ricevono sempre la foto a piena risoluzione; questa è solo la copia che resta nel vault.")
			.addDropdown((d) =>
				d
					.addOptions({
						"1600": "Ridotta — 1600 px (~130 KB)",
						"1280": "Piccola — 1280 px (~80 KB)",
						"0": "Originale — come inviata all'OCR (~900 KB)",
					})
					.setValue(String(s.archiveMaxSide))
					.onChange(async (v) => {
						s.archiveMaxSide = parseInt(v, 10);
						s.archiveQuality = s.archiveMaxSide === 1280 ? 0.6 : 0.65;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("Larghezza immagine incorporata (px)").addText((t) =>
			t.setValue(String(s.imageEmbedWidth)).onChange(async (v) => {
				const n = parseInt(v, 10);
				s.imageEmbedWidth = Number.isFinite(n) && n >= 0 ? n : 0;
				await this.plugin.saveSettings();
			}),
		);

		new Setting(containerEl)
			.setName("Mostra anteprima prima di inserire")
			.setDesc("Permette di correggere il testo a mano prima che finisca nella daily note.")
			.addToggle((tg) =>
				tg.setValue(s.showPreview).onChange(async (v) => {
					s.showPreview = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Apri la daily note al termine")
			.setDesc("Apre la daily note e scorre fino alla voce appena aggiunta.")
			.addToggle((tg) =>
			tg.setValue(s.openDailyAfter).onChange(async (v) => {
				s.openDailyAfter = v;
				await this.plugin.saveSettings();
			}),
		);

		if (cfg.source === "plugin") {
			new Setting(containerEl).setName("Cartella daily note (fallback)").addText((t) =>
				t.setValue(s.fallbackFolder).onChange(async (v) => {
					s.fallbackFolder = v.trim();
					await this.plugin.saveSettings();
				}),
			);
			new Setting(containerEl).setName("Formato data (fallback)").addText((t) =>
				t.setValue(s.fallbackFormat).onChange(async (v) => {
					s.fallbackFormat = v.trim() || "YYYY-MM-DD";
					await this.plugin.saveSettings();
				}),
			);
		}

		// ── Image ─────────────────────────────────────────────
		new Setting(containerEl).setName("Immagine").setHeading();

		new Setting(containerEl)
			.setName("Lato lungo massimo (px)")
			.setDesc("La foto viene ridimensionata prima dell'invio. 2400 è un buon compromesso per la scrittura a mano.")
			.addText((t) =>
				t.setValue(String(s.maxImageSide)).onChange(async (v) => {
					const n = parseInt(v, 10);
					s.maxImageSide = Number.isFinite(n) ? Math.min(Math.max(n, 800), 4096) : 2400;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Qualità JPEG").addSlider((sl) =>
			sl
				.setLimits(0.5, 0.95, 0.05)
				.setValue(s.jpegQuality)
				.setDynamicTooltip()
				.onChange(async (v) => {
					s.jpegQuality = v;
					await this.plugin.saveSettings();
				}),
		);
	}
}
