export type LlmProvider = "anthropic" | "openai" | "none";

export interface PaperToDailySettings {
	settingsVersion: number;

	// OCR — Azure Document Intelligence (prebuilt-read)
	azureEndpoint: string;
	azureKeySecret: string; // name of the secret in Obsidian Keychain
	ocrLocale: string; // "" = auto-detect
	lowConfidenceThreshold: number;

	// LLM correction
	llmProvider: LlmProvider;
	anthropicModel: string;
	anthropicKeySecret: string;
	openaiBaseUrl: string;
	openaiModel: string;
	openaiKeySecret: string;
	sendImageToLlm: boolean;
	highlightUncertain: boolean;
	glossary: string;
	extraInstructions: string;

	// Output
	heading: string;
	entryTemplate: string;
	saveImage: boolean;
	photoFolder: string; // "" = Obsidian's attachment folder
	archiveMaxSide: number; // 0 = save the image as sent to OCR
	archiveQuality: number;
	imageEmbedWidth: number;
	showPreview: boolean;
	openDailyAfter: boolean;

	// Image pre-processing
	maxImageSide: number;
	jpegQuality: number;

	// Fallback when neither core Daily Notes nor Periodic Notes is configured
	fallbackFolder: string;
	fallbackFormat: string;
}

export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS: PaperToDailySettings = {
	settingsVersion: SETTINGS_VERSION,

	azureEndpoint: "",
	azureKeySecret: "",
	ocrLocale: "",
	lowConfidenceThreshold: 0.8,

	llmProvider: "anthropic",
	anthropicModel: "claude-sonnet-5-5",
	anthropicKeySecret: "",
	openaiBaseUrl: "https://<risorsa>.openai.azure.com/openai/v1",
	openaiModel: "",
	openaiKeySecret: "",
	sendImageToLlm: true,
	highlightUncertain: true,
	glossary: "",
	extraInstructions: "",

	heading: "## Note cartacee",
	entryTemplate: "### {{time}}\n{{text}}\n\n{{image}}",
	saveImage: true,
	photoFolder: "",
	archiveMaxSide: 1600,
	archiveQuality: 0.65,
	imageEmbedWidth: 400,
	showPreview: true,
	openDailyAfter: true,

	maxImageSide: 2400,
	jpegQuality: 0.85,

	fallbackFolder: "",
	fallbackFormat: "YYYY-MM-DD",
};
