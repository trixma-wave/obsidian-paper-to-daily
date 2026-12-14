import { requestUrl, RequestUrlParam, RequestUrlResponse } from "obsidian";

export function getHeader(res: RequestUrlResponse, name: string): string | undefined {
	const wanted = name.toLowerCase();
	const key = Object.keys(res.headers ?? {}).find((k) => k.toLowerCase() === wanted);
	return key ? res.headers[key] : undefined;
}

export function errorMessage(res: RequestUrlResponse): string {
	let body: unknown;
	try {
		body = res.json;
	} catch {
		body = undefined;
	}
	// Gemini's OpenAI-compatible endpoint wraps errors in an array: [{ error: {...} }]
	if (Array.isArray(body)) body = body[0];
	const b = body as { error?: { message?: string; code?: string } | string; message?: string } | undefined;
	if (b) {
		if (typeof b.error === "string") return b.error;
		if (b.error?.message) return b.error.message;
		if (b.error?.code) return b.error.code;
		if (b.message) return b.message;
	}
	const text = (res.text ?? "").trim();
	return text ? text.slice(0, 300) : "risposta vuota";
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/** requestUrl with one retry on transient errors (rate limit / overload), honouring Retry-After up to 10 s. */
export async function requestWithRetry(params: RequestUrlParam, retryDelayMs = 2000): Promise<RequestUrlResponse> {
	const res = await requestUrl({ ...params, throw: false });
	if (!RETRYABLE.has(res.status)) return res;
	const ra = parseInt(getHeader(res, "retry-after") ?? "", 10);
	const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : retryDelayMs;
	await sleep(wait);
	return requestUrl({ ...params, throw: false });
}
