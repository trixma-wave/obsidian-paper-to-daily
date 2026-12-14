import { requestUrl } from "obsidian";
import { errorMessage } from "./http";
import { PreparedImage } from "./image";
import { OcrPage } from "./ocr";

const VISION_MIMES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export interface CorrectionInput {
	pages: OcrPage[];
	images: PreparedImage[] | null; // null = don't send photos
	glossary: string;
	extraInstructions: string;
	highlightUncertain: boolean;
}

export function buildSystemPrompt(withImages: boolean, highlightUncertain: boolean, extra: string): string {
	const src = withImages ? "the raw OCR text and the original photo(s) of the page" : "the raw OCR text";
	const lines = [
		"You proofread OCR output of the author's own handwritten paper notes (notebook / daily journal).",
		`You receive ${src}. Your only job is to fix recognition errors.`,
		"",
		"Rules:",
		`- Fix misread characters, split or merged words, wrong accents, garbled punctuation and broken line wraps, using the surrounding context${withImages ? ", the photo" : ""} and the glossary.`,
		"- Do NOT paraphrase, summarise, translate, reorder, complete sentences or add content. Keep the author's wording, abbreviations and language(s), even when informal or ungrammatical.",
		"- Keep the original structure and render it as clean Markdown: lists stay lists; empty check boxes (☐, □, [ ]) become \"- [ ] \", ticked ones become \"- [x] \"; arrows stay as →. Do not add headings.",
		"- Join lines that were wrapped only because of the paper width; keep intentional line breaks.",
		"- Ignore page artefacts: printed notebook headers, page numbers, ruling, margins, stains.",
		highlightUncertain
			? "- If a word is still illegible or you are not reasonably sure of your correction, write your best guess wrapped as ==guess== (Obsidian highlight). Never invent text that is not on the page."
			: "- If a word is illegible, keep the OCR reading. Never invent text that is not on the page.",
		"- Output ONLY the corrected Markdown, with no preamble, explanations or code fences.",
	];
	if (extra.trim()) lines.push("", "Additional instructions from the author:", extra.trim());
	return lines.join("\n");
}

export function buildUserText(input: CorrectionInput): string {
	const parts: string[] = [];
	const glossary = input.glossary
		.split(/[\n,;]+/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (glossary.length) parts.push(`Glossary (names and terms the author often uses): ${glossary.join(", ")}`);

	const low = Array.from(new Set(input.pages.flatMap((p) => p.lowConfidence)));
	if (low.length) parts.push(`Words the OCR engine was unsure about: ${low.join(" · ")}`);

	input.pages.forEach((p, i) => {
		const label = input.pages.length > 1 ? `Raw OCR text — page ${i + 1}` : "Raw OCR text";
		parts.push(`${label}:\n<<<\n${p.text || "(OCR returned no text — read it from the photo)"}\n>>>`);
	});
	if (input.pages.length > 1) parts.push("Return the pages concatenated in order, as one continuous note.");
	return parts.join("\n\n");
}

/** Removes accidental code fences / leading labels some models add. */
export function cleanLlmOutput(s: string): string {
	let out = s.trim();
	const fence = out.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
	if (fence) out = fence[1].trim();
	return out;
}

function visionImages(images: PreparedImage[] | null): PreparedImage[] {
	return (images ?? []).filter((im) => VISION_MIMES.has(im.mime));
}

export async function correctWithAnthropic(
	apiKey: string,
	model: string,
	input: CorrectionInput,
): Promise<string> {
	const imgs = visionImages(input.images);
	const content: unknown[] = imgs.map((im) => ({
		type: "image",
		source: { type: "base64", media_type: im.mime, data: im.base64 },
	}));
	content.push({ type: "text", text: buildUserText(input) });

	const res = await requestUrl({
		url: "https://api.anthropic.com/v1/messages",
		method: "POST",
		contentType: "application/json",
		headers: {
			"x-api-key": apiKey,
			"anthropic-version": "2023-06-01",
		},
		body: JSON.stringify({
			model,
			max_tokens: 4096,
			system: buildSystemPrompt(imgs.length > 0, input.highlightUncertain, input.extraInstructions),
			messages: [{ role: "user", content }],
		}),
		throw: false,
	});
	if (res.status !== 200) throw new Error(`Anthropic (${res.status}): ${errorMessage(res)}`);
	const blocks = (res.json?.content ?? []) as { type: string; text?: string }[];
	const text = blocks
		.filter((b) => b.type === "text")
		.map((b) => b.text ?? "")
		.join("");
	if (!text.trim()) throw new Error("Anthropic: risposta senza testo");
	return cleanLlmOutput(text);
}

/** OpenAI-compatible Chat Completions: Azure OpenAI / Foundry v1, OpenAI, Ollama, LM Studio… */
export async function correctWithOpenAiCompatible(
	baseUrl: string,
	apiKey: string,
	model: string,
	input: CorrectionInput,
): Promise<string> {
	const imgs = visionImages(input.images);
	const userContent: unknown[] = [{ type: "text", text: buildUserText(input) }];
	for (const im of imgs) {
		userContent.push({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.base64}` } });
	}

	const base = baseUrl.trim().replace(/\/+$/, "");
	const headers: Record<string, string> = {};
	if (apiKey) {
		headers["Authorization"] = `Bearer ${apiKey}`;
		if (/\.azure\.com/i.test(base)) headers["api-key"] = apiKey;
	}

	const res = await requestUrl({
		url: `${base}/chat/completions`,
		method: "POST",
		contentType: "application/json",
		headers,
		body: JSON.stringify({
			model,
			messages: [
				{
					role: "system",
					content: buildSystemPrompt(imgs.length > 0, input.highlightUncertain, input.extraInstructions),
				},
				{ role: "user", content: userContent },
			],
		}),
		throw: false,
	});
	if (res.status !== 200) throw new Error(`LLM (${res.status}): ${errorMessage(res)}`);
	const text: string | undefined = res.json?.choices?.[0]?.message?.content;
	if (!text?.trim()) throw new Error("LLM: risposta senza testo");
	return cleanLlmOutput(text);
}
