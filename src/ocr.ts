import { requestUrl } from "obsidian";
import { errorMessage, getHeader, sleep } from "./http";
import { PreparedImage } from "./image";

export const DI_API_VERSION = "2024-11-30";

export interface OcrPage {
	text: string;
	/** Words the OCR engine was unsure about — passed to the LLM as hints. */
	lowConfidence: string[];
}

interface DiWord {
	content?: string;
	confidence?: number;
}
interface DiAnalyzeResult {
	content?: string;
	pages?: { words?: DiWord[] }[];
}
interface DiOperation {
	status?: "notStarted" | "running" | "succeeded" | "failed" | "canceled";
	analyzeResult?: DiAnalyzeResult;
	error?: { message?: string; code?: string };
}

export function parseAnalyzeResult(ar: DiAnalyzeResult | undefined, threshold: number): OcrPage {
	const text = (ar?.content ?? "").trim();
	const low = new Set<string>();
	for (const page of ar?.pages ?? []) {
		for (const w of page.words ?? []) {
			const c = w.content?.trim();
			if (c && typeof w.confidence === "number" && w.confidence < threshold) low.add(c);
		}
	}
	return { text, lowConfidence: Array.from(low).slice(0, 100) };
}

/** Azure AI Document Intelligence v4.0 — prebuilt-read (handwriting-capable OCR). */
export async function azureRead(
	endpoint: string,
	key: string,
	image: PreparedImage,
	opts: { locale?: string; lowConfidenceThreshold: number; timeoutMs?: number },
): Promise<OcrPage> {
	const base = endpoint.trim().replace(/\/+$/, "");
	let url = `${base}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${DI_API_VERSION}`;
	if (opts.locale?.trim()) url += `&locale=${encodeURIComponent(opts.locale.trim())}`;

	const start = await requestUrl({
		url,
		method: "POST",
		contentType: "application/json",
		headers: { "Ocp-Apim-Subscription-Key": key },
		body: JSON.stringify({ base64Source: image.base64 }),
		throw: false,
	});
	if (start.status !== 202) throw new Error(`Azure OCR (${start.status}): ${errorMessage(start)}`);

	const opUrl = getHeader(start, "operation-location");
	if (!opUrl) throw new Error("Azure OCR: header Operation-Location mancante");

	const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
	let wait = 1000; // F0 tier allows 1 GET/s
	while (Date.now() < deadline) {
		await sleep(wait);
		const res = await requestUrl({
			url: opUrl,
			method: "GET",
			headers: { "Ocp-Apim-Subscription-Key": key },
			throw: false,
		});
		if (res.status === 429) {
			const ra = parseInt(getHeader(res, "retry-after") ?? "", 10);
			wait = (Number.isFinite(ra) && ra > 0 ? ra : 2) * 1000;
			continue;
		}
		if (res.status !== 200) throw new Error(`Azure OCR (${res.status}): ${errorMessage(res)}`);

		const op = res.json as DiOperation;
		if (op.status === "succeeded") return parseAnalyzeResult(op.analyzeResult, opts.lowConfidenceThreshold);
		if (op.status === "failed" || op.status === "canceled") {
			throw new Error(`Azure OCR: ${op.error?.message ?? op.status}`);
		}
		wait = Math.min(Math.round(wait * 1.4), 3000);
	}
	throw new Error("Azure OCR: timeout in attesa del risultato");
}
