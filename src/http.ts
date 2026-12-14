import { RequestUrlResponse } from "obsidian";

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
