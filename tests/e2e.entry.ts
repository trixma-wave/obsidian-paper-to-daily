/* End-to-end run of the real plugin code in a real browser (DOM, canvas, Blob), with Obsidian + HTTP mocked. */
import { http, makeApp, notices, Req, FakeRes } from "obsidian";
import PaperToDailyPlugin from "../src/main";
import { MAX_IMAGE_BYTES, prepareImage } from "../src/image";
import { DEFAULT_SETTINGS, PaperToDailySettings } from "../src/settings";

type Result = { name: string; ok: boolean; err?: string };
const results: Result[] = [];
function assert(cond: unknown, msg: string): asserts cond {
	if (!cond) throw new Error(msg);
}
async function test(name: string, fn: () => Promise<void>) {
	try {
		await fn();
		results.push({ name, ok: true });
	} catch (e) {
		results.push({ name, ok: false, err: (e as Error).stack ?? String(e) });
	}
}

async function canvasFile(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, q = 0.92): Promise<File> {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	const ctx = c.getContext("2d")!;
	draw(ctx);
	const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg", q));
	return new File([blob], "IMG_0001.JPG", { type: "image/jpeg" });
}

const photo = () =>
	canvasFile(4032, 3024, (ctx) => {
		ctx.fillStyle = "#f5f1e6";
		ctx.fillRect(0, 0, 4032, 3024);
		ctx.strokeStyle = "#9bb";
		for (let y = 200; y < 3024; y += 110) {
			ctx.beginPath();
			ctx.moveTo(0, y);
			ctx.lineTo(4032, y);
			ctx.stroke();
		}
		ctx.fillStyle = "#123";
		ctx.font = "italic 90px cursive";
		ctx.fillText("Riunione con Marco — HARA", 300, 420);
		ctx.fillText("[ ] mandare mail a Fabrizio", 300, 640);
	});

const OCR_TEXT = "Riunlone con Marco - HARA\n[ ] mandare mall a Fabrlzio";
const LLM_TEXT = "Riunione con Marco — HARA\n- [ ] mandare mail a Fabrizio";

function defaultHandler(overrides: Partial<Record<"ocr" | "anthropic" | "openai", (r: Req) => FakeRes>> = {}) {
	return (r: Req): FakeRes => {
		if (r.url.includes(":analyze")) return { status: 202, headers: { "Operation-Location": "https://az/op/42" } };
		if (r.url.startsWith("https://az/op/"))
			return overrides.ocr?.(r) ?? {
				status: 200,
				json: {
					status: "succeeded",
					analyzeResult: {
						content: OCR_TEXT,
						pages: [{ words: [{ content: "Riunlone", confidence: 0.3 }, { content: "Fabrlzio", confidence: 0.5 }] }],
					},
				},
			};
		if (r.url === "https://api.anthropic.com/v1/messages")
			return overrides.anthropic?.(r) ?? { status: 200, json: { content: [{ type: "text", text: LLM_TEXT }] } };
		if (r.url.endsWith("/chat/completions"))
			return overrides.openai?.(r) ?? { status: 200, json: { choices: [{ message: { content: LLM_TEXT } }] } };
		return { status: 404, json: { error: { message: `unexpected ${r.url}` } } };
	};
}

const TEMPLATE = "# {{title}}\n\n## Agenda\n\n## Note cartacee\n\n## Riflessioni\n";

async function setup(over: Partial<PaperToDailySettings> = {}, secrets: Record<string, string> = { az: "AZ", ant: "ANT", oai: "OAI" }) {
	const app = makeApp({
		secrets,
		core: { enabled: true, options: { folder: "Daily", format: "YYYY-MM-DD", template: "Templates/Daily" } },
		attachmentFolder: "Allegati/Carta",
	});
	await app.vault.createFolder("Templates");
	await app.vault.create("Templates/Daily.md", TEMPLATE);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const plugin = new PaperToDailyPlugin(app as any, { id: "paper-to-daily" } as any);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(plugin as any).data = {
		azureEndpoint: "https://res.cognitiveservices.azure.com",
		azureKeySecret: "az",
		anthropicKeySecret: "ant",
		openaiKeySecret: "oai",
		showPreview: false,
		...over,
	};
	await plugin.onload();
	http.calls = [];
	notices.length = 0;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const run = (files: File[]) => (plugin as any).process(files) as Promise<void>;
	const today = window.moment ? "" : "";
	void today;
	return { app, plugin, run };
}

function dailyPath(app: ReturnType<typeof makeApp>) {
	const p = Array.from(app.vault.files.keys()).find((k) => k.startsWith("Daily/") && k.endsWith(".md"));
	assert(p, "daily note not created");
	return p;
}

async function waitFor<T>(fn: () => T | null | undefined, ms = 5000): Promise<T> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = fn();
		if (v) return v;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error("waitFor timeout");
}

declare global {
	interface Window {
		runE2E: () => Promise<Result[]>;
		moment?: unknown;
	}
}

window.runE2E = async () => {
	// ── image pipeline ─────────────────────────────────
	await test("image: 12 MP photo → 2400×1800 JPEG under size cap", async () => {
		const im = await prepareImage(await photo(), 2400, 0.85);
		assert(im.width === 2400 && im.height === 1800, `dims ${im.width}x${im.height}`);
		assert(im.mime === "image/jpeg", im.mime);
		assert(im.base64.startsWith("/9j/"), "not JPEG");
		assert(im.data.byteLength <= MAX_IMAGE_BYTES, "too big");
		assert(im.objectUrl.startsWith("blob:"), "no object url");
		im.revoke();
	});

	await test("image: noisy 12 MP at max res is recompressed under the cap", async () => {
		const noisy = await canvasFile(
			4032,
			3024,
			(ctx) => {
				const d = ctx.createImageData(4032, 3024);
				for (let i = 0; i < d.data.length; i++) d.data[i] = (Math.random() * 255) | 0;
				ctx.putImageData(d, 0, 0);
			},
			0.98,
		);
		const im = await prepareImage(noisy, 4096, 0.95);
		assert(im.data.byteLength <= MAX_IMAGE_BYTES, `size ${im.data.byteLength}`);
		assert(im.width === 4032, `w ${im.width}`);
	});

	await test("image: undecodable file falls back to original bytes", async () => {
		const f = new File([new Uint8Array([0, 1, 2, 3, 4, 5])], "x.heic", { type: "image/heic" });
		const im = await prepareImage(f, 2400, 0.85);
		assert(im.mime === "image/heic" && im.width === 0 && im.data.byteLength === 6, "fallback failed");
	});

	// ── full flow ──────────────────────────────────────
	await test("flow: Anthropic, creates daily from template, saves photo, inserts under heading", async () => {
		const { app, run } = await setup();
		http.handler = defaultHandler();
		await run([await photo()]);
		const p = dailyPath(app);
		const txt = app.vault.text(p);
		const att = Array.from(app.vault.files.keys()).filter((k) => k.startsWith("Allegati/Carta/carta-"));
		assert(att.length === 1 && att[0].endsWith(".jpg"), `attachments: ${att}`);
		const saved = app.vault.contents.get(att[0]) as ArrayBuffer;
		const bmp = await createImageBitmap(new Blob([saved], { type: "image/jpeg" }));
		assert(Math.max(bmp.width, bmp.height) === 1600, `saved copy is ${bmp.width}x${bmp.height}, expected long side 1600`);
		const name = att[0].split("/").pop();
		const re = new RegExp(
			`## Note cartacee\\n\\n### \\d\\d:\\d\\d\\n${LLM_TEXT.replace(/[[\]]/g, "\\$&")}\\n\\n!\\[\\[${name}\\|400\\]\\]\\n\\n## Riflessioni`,
		);
		assert(re.test(txt), `daily content:\n${txt}`);
		assert(txt.startsWith(`# ${p.slice(6, -3)}\n`), "template title");
		const urls = http.calls.map((c) => c.url);
		assert(urls[0].includes("prebuilt-read:analyze") && urls[1] === "https://az/op/42" && urls[2].includes("anthropic"), urls.join(","));
		const body = JSON.parse(http.calls[2].body as string);
		assert(body.messages[0].content[0].type === "image", "photo not sent to LLM");
		assert(/Riunlone · Fabrlzio/.test(body.messages[0].content[1].text), "low-confidence hints missing: " + JSON.stringify(body.messages[0].content[1].text));
		assert(notices.some((n) => n.startsWith("✅ Aggiunto a")), notices.join("|"));
		assert(app.opened.length === 1 && app.opened[0].path === p, `opened: ${JSON.stringify(app.opened)}`);
		const lines = txt.split("\n");
		assert(/^### \d\d:\d\d$/.test(lines[app.opened[0].line ?? -1] ?? ""), `scroll line ${app.opened[0].line} -> ${lines[app.opened[0].line ?? 0]}`);
	});

	await test("settings migration: old install with openDailyAfter=false gets it turned on once", async () => {
		const { plugin } = await setup({ openDailyAfter: false });
		assert(plugin.settings.openDailyAfter === true && plugin.settings.settingsVersion === 2, JSON.stringify(plugin.settings));
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const again = (plugin as any).data;
		again.openDailyAfter = false; // user turns it off after migration
		await plugin.loadSettings();
		assert(plugin.settings.openDailyAfter === false, "user choice after migration must be kept");
	});

	await test("flow: custom photo folder (created, unique names) and embed in the note", async () => {
		const { app, run } = await setup({ photoFolder: "0000-00/Foto carta" });
		http.handler = defaultHandler();
		await run([await photo()]);
		await run([await photo()]);
		const inFolder = Array.from(app.vault.files.keys()).filter((k) => k.startsWith("0000-00/Foto carta/carta-"));
		assert(inFolder.length === 2, `photos: ${inFolder}`);
		assert(!Array.from(app.vault.files.keys()).some((k) => k.startsWith("Allegati/")), "used attachment folder");
		const txt = app.vault.text(dailyPath(app));
		for (const f of inFolder) assert(txt.includes(`![[${f.split("/").pop()}|400]]`), `embed missing for ${f}:\n${txt}`);
	});

	await test("flow: archive size 'Originale' keeps the image as sent (2400 px)", async () => {
		const { app, run } = await setup({ archiveMaxSide: 0 });
		http.handler = defaultHandler();
		await run([await photo()]);
		const att = Array.from(app.vault.files.keys()).find((k) => k.startsWith("Allegati/Carta/carta-"))!;
		const bmp = await createImageBitmap(new Blob([app.vault.contents.get(att) as ArrayBuffer], { type: "image/jpeg" }));
		assert(Math.max(bmp.width, bmp.height) === 2400, `${bmp.width}x${bmp.height}`);
	});

	await test("flow: second capture is appended after the first, same section", async () => {
		const { app, run } = await setup();
		http.handler = defaultHandler();
		await run([await photo()]);
		http.handler = defaultHandler({
			anthropic: () => ({ status: 200, json: { content: [{ type: "text", text: "Seconda pagina" }] } }),
		});
		await run([await photo()]);
		const txt = app.vault.text(dailyPath(app));
		const iFirst = txt.indexOf(LLM_TEXT);
		const iSecond = txt.indexOf("Seconda pagina");
		const iNext = txt.indexOf("## Riflessioni");
		assert(iFirst > 0 && iSecond > iFirst && iNext > iSecond, txt);
		assert((txt.match(/## Note cartacee/g) ?? []).length === 1, "heading duplicated");
	});

	await test("flow: multi-page import → one entry, two images, one LLM call", async () => {
		const { app, run } = await setup();
		http.handler = defaultHandler();
		await run([await photo(), await photo()]);
		const ocrPosts = http.calls.filter((c) => c.url.includes(":analyze")).length;
		const llm = http.calls.filter((c) => c.url.includes("anthropic"));
		assert(ocrPosts === 2 && llm.length === 1, `ocr ${ocrPosts}, llm ${llm.length}`);
		assert(JSON.parse(llm[0].body as string).messages[0].content.length === 3, "expected 2 images + text");
		const txt = app.vault.text(dailyPath(app));
		assert(/-p1\.jpg\|400\]\]\n!\[\[carta-.*-p2\.jpg\|400\]\]/.test(txt), txt);
	});

	await test("flow: LLM failure → raw OCR inserted + warning", async () => {
		const { app, run } = await setup();
		http.handler = defaultHandler({ anthropic: () => ({ status: 529, json: { error: { message: "Overloaded" } } }) });
		await run([await photo()]);
		const txt = app.vault.text(dailyPath(app));
		assert(txt.includes(OCR_TEXT), txt);
		assert(notices.some((n) => n.includes("Correzione LLM fallita") && n.includes("Overloaded")), notices.join("|"));
	});

	await test("flow: preview modal — edit text and confirm", async () => {
		const { app, run } = await setup({ showPreview: true });
		http.handler = defaultHandler();
		const pending = run([await photo()]);
		const ta = await waitFor(() => document.querySelector<HTMLTextAreaElement>(".p2d-text"));
		assert(ta.value === LLM_TEXT, `textarea: ${ta.value}`);
		const thumb = document.querySelector<HTMLImageElement>(".p2d-thumbs img");
		assert(thumb?.src.startsWith("blob:"), "thumbnail missing");
		assert(document.querySelector(".p2d-raw pre")?.textContent === OCR_TEXT, "raw OCR missing");
		ta.value = "Testo corretto a mano";
		const cta = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Aggiungi alla daily note")!;
		cta.click();
		await pending;
		const txt = app.vault.text(dailyPath(app));
		assert(txt.includes("Testo corretto a mano") && !txt.includes(LLM_TEXT), txt);
		assert(!document.querySelector(".p2d-text"), "modal not closed");
	});

	await test("flow: preview modal — cancel writes nothing", async () => {
		const { app, run } = await setup({ showPreview: true });
		http.handler = defaultHandler();
		const pending = run([await photo()]);
		await waitFor(() => document.querySelector(".p2d-text"));
		Array.from(document.querySelectorAll("button"))
			.find((b) => b.textContent === "Annulla")!
			.click();
		await pending;
		const anyDaily = Array.from(app.vault.files.keys()).some((k) => k.startsWith("Daily/"));
		const anyAtt = Array.from(app.vault.files.keys()).some((k) => k.startsWith("Allegati/"));
		assert(!anyDaily && !anyAtt, "something was written");
		assert(notices.includes("Paper to Daily: annullato."), notices.join("|"));
	});

	await test("flow: missing Azure key → no requests, clear notice", async () => {
		const { run } = await setup({}, { ant: "ANT" });
		http.handler = defaultHandler();
		await run([await photo()]);
		assert(http.calls.length === 0, "requests were made");
		assert(notices.some((n) => n.includes("chiave Azure")), notices.join("|"));
	});

	await test("flow: Azure OpenAI v1, no photo to LLM, no image saved", async () => {
		const { app, run } = await setup({
			llmProvider: "openai",
			openaiBaseUrl: "https://res.openai.azure.com/openai/v1",
			openaiModel: "gpt-dep",
			sendImageToLlm: false,
			saveImage: false,
		});
		http.handler = defaultHandler();
		await run([await photo()]);
		const call = http.calls.find((c) => c.url.endsWith("/chat/completions"))!;
		assert(call.headers?.["api-key"] === "OAI", "api-key header");
		const uc = JSON.parse(call.body as string).messages[1].content;
		assert(uc.length === 1 && uc[0].type === "text", "image should not be sent");
		const txt = app.vault.text(dailyPath(app));
		assert(txt.includes(LLM_TEXT) && !txt.includes("![["), txt);
		assert(!Array.from(app.vault.files.keys()).some((k) => k.startsWith("Allegati/")), "image saved");
	});

	await test("flow: provider 'none' → raw OCR; empty OCR → nothing written", async () => {
		const a = await setup({ llmProvider: "none" });
		http.handler = defaultHandler();
		await a.run([await photo()]);
		assert(a.app.vault.text(dailyPath(a.app)).includes(OCR_TEXT), "raw OCR not inserted");
		assert(!http.calls.some((c) => c.url.includes("anthropic")), "LLM called");

		const b = await setup({ llmProvider: "none" });
		http.handler = defaultHandler({ ocr: () => ({ status: 200, json: { status: "succeeded", analyzeResult: { content: "" } } }) });
		await b.run([await photo()]);
		assert(!Array.from(b.app.vault.files.keys()).some((k) => k.startsWith("Daily/")), "daily created for empty OCR");
		assert(notices.some((n) => n.includes("nessun testo")), notices.join("|"));
	});

	await test("flow: empty OCR but LLM reads the photo", async () => {
		const { app, run } = await setup();
		http.handler = defaultHandler({ ocr: () => ({ status: 200, json: { status: "succeeded", analyzeResult: { content: "" } } }) });
		await run([await photo()]);
		assert(app.vault.text(dailyPath(app)).includes(LLM_TEXT), "LLM result missing");
	});

	return results;
};
