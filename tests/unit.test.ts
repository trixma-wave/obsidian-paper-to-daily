import assert from "node:assert/strict";
import { http, makeApp, moment, TFile, TFolder } from "obsidian";
import { getDailyConfig, getOrCreateDailyNote } from "../src/daily";
import { buildSystemPrompt, buildUserText, cleanLlmOutput, correctWithAnthropic, correctWithOpenAiCompatible } from "../src/llm";
import { applyDailyTemplate, insertUnderHeading, lineOfLastOccurrence, renderEntry } from "../src/markdown";
import { azureRead, DI_API_VERSION } from "../src/ocr";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { PreparedImage } from "../src/image";

let passed = 0;
const tests: [string, () => unknown][] = [];
const test = (name: string, fn: () => unknown) => tests.push([name, fn]);

const img = (mime = "image/jpeg"): PreparedImage => ({
	data: new ArrayBuffer(4),
	base64: "QUJDRA==",
	mime,
	width: 10,
	height: 10,
	objectUrl: "",
	revoke: () => {},
});

// ── markdown ───────────────────────────────────────────
const H = "## Note cartacee";

test("insert: heading in the middle, entries go before next ## section and after existing ### entries", () => {
	const note = [
		"# 2026-12-14",
		"## Agenda",
		"- call",
		"",
		H,
		"",
		"### 08:10",
		"first",
		"",
		"## Riflessioni",
		"text",
		"",
	].join("\n");
	const out = insertUnderHeading(note, H, "### 09:00\nsecond");
	assert.equal(
		out,
		["# 2026-12-14", "## Agenda", "- call", "", H, "", "### 08:10", "first", "", "### 09:00", "second", "", "## Riflessioni", "text", ""].join("\n"),
	);
});

test("insert: heading at the end of note", () => {
	const out = insertUnderHeading(`# T\n${H}\n`, H, "x");
	assert.equal(out, `# T\n${H}\n\nx\n`);
});

test("insert: missing heading is appended", () => {
	const out = insertUnderHeading("# T\nbody\n\n\n", H, "x");
	assert.equal(out, `# T\nbody\n\n${H}\n\nx\n`);
});

test("insert: empty note", () => {
	assert.equal(insertUnderHeading("", H, "x"), `${H}\n\nx\n`);
});

test("insert: empty heading appends at the end", () => {
	assert.equal(insertUnderHeading("a\n", "", "x"), "a\n\nx\n");
});

test("insert: heading inside a code fence is ignored, heading match is case/space-insensitive", () => {
	const note = "```\n## Note cartacee\n```\n##   note CARTACEE  \nold\n# Top\n";
	const out = insertUnderHeading(note, H, "new");
	assert.equal(out, "```\n## Note cartacee\n```\n##   note CARTACEE  \nold\n\nnew\n\n# Top\n");
});

test("insert: '## ' inside a fenced block within the section does not end it", () => {
	const note = `${H}\n\n\`\`\`md\n## not a heading\n\`\`\`\n\n## Next\n`;
	const out = insertUnderHeading(note, H, "x");
	assert.equal(out, `${H}\n\n\`\`\`md\n## not a heading\n\`\`\`\n\nx\n\n## Next\n`);
});

test("renderEntry: no image → no trailing blank lines", () => {
	const out = renderEntry(DEFAULT_SETTINGS.entryTemplate, { text: "ciao", time: "09:15", date: "x", image: "" });
	assert.equal(out, "### 09:15\nciao");
});

test("renderEntry: with image and unknown placeholder kept", () => {
	const out = renderEntry("{{time}} {{foo}}\n{{text}}\n\n{{image}}", { text: "t", time: "1", image: "![[a.jpg|400]]" });
	assert.equal(out, "1 {{foo}}\nt\n\n![[a.jpg|400]]");
});

test("lineOfLastOccurrence", () => {
	assert.equal(lineOfLastOccurrence("a\nb\n### 09:00\nx\n\n### 09:00\nx\n", "### 09:00\nx"), 5);
	assert.equal(lineOfLastOccurrence("abc", "zzz"), -1);
	assert.equal(lineOfLastOccurrence("### 1\nx", "### 1"), 0);
});

test("applyDailyTemplate", () => {
	const m = moment("2026-12-14T09:05:00");
	const out = applyDailyTemplate("# {{title}}\n{{date}} {{time}} {{date:dddd}} {{ time : HH }}", "2026-12-14", (f) => m.format(f), "YYYY-MM-DD");
	assert.equal(out, "# 2026-12-14\n2026-12-14 09:05 Monday 09");
});

// ── llm prompt / parsing ───────────────────────────────
test("prompt contents", () => {
	const sys = buildSystemPrompt(true, true, "Le righe con * sono task");
	assert.match(sys, /original photo/);
	assert.match(sys, /==guess==/);
	assert.match(sys, /Le righe con \* sono task/);
	assert.doesNotMatch(buildSystemPrompt(false, false, ""), /photo|==guess==/);

	const user = buildUserText({
		pages: [
			{ text: "Riunlone con Marco", lowConfidence: ["Riunlone"] },
			{ text: "", lowConfidence: ["Riunlone", "xx"] },
		],
		images: null,
		glossary: "ALTEN, Foundry\nHARA",
		extraInstructions: "",
		highlightUncertain: true,
	});
	assert.match(user, /Glossary .*: ALTEN, Foundry, HARA/);
	assert.match(user, /unsure about: Riunlone · xx/);
	assert.match(user, /page 1:\n<<<\nRiunlone con Marco\n>>>/);
	assert.match(user, /page 2:\n<<<\n\(OCR returned no text/);
});

test("cleanLlmOutput strips code fences", () => {
	assert.equal(cleanLlmOutput("```markdown\n- a\n- b\n```"), "- a\n- b");
	assert.equal(cleanLlmOutput("  plain  "), "plain");
});

// ── OCR request flow ───────────────────────────────────
test("azureRead: request shape, polling, low-confidence words", async () => {
	http.calls = [];
	let polls = 0;
	http.handler = (r) => {
		if (r.method === "POST") return { status: 202, headers: { "Operation-Location": "https://x/op/1?api-version=2024-11-30" } };
		polls++;
		if (polls === 1) return { status: 200, json: { status: "running" } };
		return {
			status: 200,
			json: {
				status: "succeeded",
				analyzeResult: {
					content: "Riunlone con Marco\n- [ ] HARA",
					pages: [
						{
							words: [
								{ content: "Riunlone", confidence: 0.41 },
								{ content: "con", confidence: 0.99 },
								{ content: "HARA", confidence: 0.62 },
							],
						},
					],
				},
			},
		};
	};
	const res = await azureRead("https://res.cognitiveservices.azure.com/", "KEY", img(), {
		locale: "it",
		lowConfidenceThreshold: 0.8,
	});
	assert.equal(res.text, "Riunlone con Marco\n- [ ] HARA");
	assert.deepEqual(res.lowConfidence, ["Riunlone", "HARA"]);
	const post = http.calls[0];
	assert.equal(
		post.url,
		`https://res.cognitiveservices.azure.com/documentintelligence/documentModels/prebuilt-read:analyze?api-version=${DI_API_VERSION}&locale=it`,
	);
	assert.equal(post.headers?.["Ocp-Apim-Subscription-Key"], "KEY");
	assert.equal(post.contentType, "application/json");
	assert.deepEqual(JSON.parse(post.body as string), { base64Source: "QUJDRA==" });
	assert.equal(post.throw, false);
	assert.equal(http.calls[1].url, "https://x/op/1?api-version=2024-11-30");
	assert.equal(http.calls[1].headers?.["Ocp-Apim-Subscription-Key"], "KEY");
	assert.equal(polls, 2);
});

test("azureRead: 401 surfaces the Azure message", async () => {
	http.handler = () => ({ status: 401, json: { error: { code: "401", message: "Access denied due to invalid subscription key" } } });
	await assert.rejects(
		azureRead("https://r", "bad", img(), { lowConfidenceThreshold: 0.8 }),
		/Azure OCR \(401\): Access denied due to invalid subscription key/,
	);
});

test("azureRead: 429 on poll is retried, failed status throws", async () => {
	let n = 0;
	http.handler = (r) => {
		if (r.method === "POST") return { status: 202, headers: { "operation-location": "https://x/op/2" } };
		n++;
		if (n === 1) return { status: 429, headers: { "Retry-After": "1" } };
		return { status: 200, json: { status: "failed", error: { message: "InvalidImage" } } };
	};
	await assert.rejects(azureRead("https://r", "k", img(), { lowConfidenceThreshold: 0.8 }), /Azure OCR: InvalidImage/);
	assert.equal(n, 2);
});

// ── LLM request shapes ─────────────────────────────────
const corrInput = {
	pages: [{ text: "Riunlone con Marco", lowConfidence: ["Riunlone"] }],
	images: [img(), img("image/heic")],
	glossary: "",
	extraInstructions: "",
	highlightUncertain: true,
};

test("Anthropic: headers, image-before-text, heic filtered, text joined", async () => {
	http.calls = [];
	http.handler = () => ({ status: 200, json: { content: [{ type: "text", text: "Riunione con " }, { type: "text", text: "Marco" }] } });
	const out = await correctWithAnthropic("sk-ant", "claude-sonnet-5-5", corrInput);
	assert.equal(out, "Riunione con Marco");
	const r = http.calls[0];
	assert.equal(r.url, "https://api.anthropic.com/v1/messages");
	assert.equal(r.headers?.["x-api-key"], "sk-ant");
	assert.equal(r.headers?.["anthropic-version"], "2023-06-01");
	const body = JSON.parse(r.body as string);
	assert.equal(body.model, "claude-sonnet-5-5");
	assert.equal(body.max_tokens, 4096);
	assert.match(body.system, /original photo/);
	const content = body.messages[0].content;
	assert.equal(content.length, 2, "heic must be filtered out");
	assert.deepEqual(content[0], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJDRA==" } });
	assert.equal(content[1].type, "text");
});

test("Anthropic: error message", async () => {
	http.handler = () => ({ status: 404, json: { type: "error", error: { type: "not_found_error", message: "model: foo" } } });
	await assert.rejects(correctWithAnthropic("k", "foo", corrInput), /Anthropic \(404\): model: foo/);
});

test("OpenAI-compatible on Azure: url, both auth headers, data-URL image", async () => {
	http.calls = [];
	http.handler = () => ({ status: 200, json: { choices: [{ message: { content: "```\nRiunione con Marco\n```" } }] } });
	const out = await correctWithOpenAiCompatible("https://res.openai.azure.com/openai/v1/", "AZKEY", "gpt-dep", corrInput);
	assert.equal(out, "Riunione con Marco");
	const r = http.calls[0];
	assert.equal(r.url, "https://res.openai.azure.com/openai/v1/chat/completions");
	assert.equal(r.headers?.["Authorization"], "Bearer AZKEY");
	assert.equal(r.headers?.["api-key"], "AZKEY");
	const body = JSON.parse(r.body as string);
	assert.equal(body.model, "gpt-dep");
	assert.equal(body.messages[0].role, "system");
	const uc = body.messages[1].content;
	assert.equal(uc.length, 2);
	assert.equal(uc[1].image_url.url, "data:image/jpeg;base64,QUJDRA==");
	assert.equal(body.temperature, undefined);
});

test("OpenAI-compatible local server: no auth headers without key", async () => {
	http.calls = [];
	http.handler = () => ({ status: 200, json: { choices: [{ message: { content: "ok" } }] } });
	await correctWithOpenAiCompatible("http://localhost:11434/v1", "", "llava", { ...corrInput, images: null });
	assert.deepEqual(http.calls[0].headers, {});
	const uc = JSON.parse(http.calls[0].body as string).messages[1].content;
	assert.equal(uc.length, 1);
});

test("Gemini (OpenAI-compatible): retries once on 503, then succeeds", async () => {
	http.calls = [];
	let n = 0;
	http.handler = () => {
		n++;
		if (n === 1)
			return { status: 503, json: [{ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }] };
		return { status: 200, json: { choices: [{ message: { content: "Riunione con Marco" } }] } };
	};
	const out = await correctWithOpenAiCompatible("https://generativelanguage.googleapis.com/v1beta/openai", "AIzaKEY", "gemini-flash-lite-latest", corrInput);
	assert.equal(out, "Riunione con Marco");
	assert.equal(http.calls.length, 2);
	assert.equal(http.calls[0].url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
	assert.equal(http.calls[0].headers?.["Authorization"], "Bearer AIzaKEY");
	assert.equal(http.calls[0].headers?.["api-key"], undefined, "no Azure header for Google");
});

test("Gemini array-wrapped error is shown readably after the retry fails", async () => {
	http.handler = () => ({ status: 503, json: [{ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }] });
	await assert.rejects(
		correctWithOpenAiCompatible("https://generativelanguage.googleapis.com/v1beta/openai", "k", "m", corrInput),
		/LLM \(503\): This model is currently experiencing high demand\./,
	);
});

// ── Daily note resolution / creation ───────────────────
test("daily: core plugin config, nested format, template applied, idempotent", async () => {
	const app = makeApp({
		core: { enabled: true, options: { folder: "Journal", format: "YYYY/MM/YYYY-MM-DD", template: "Templates/Daily" } },
	});
	await app.vault.createFolder("Templates");
	await app.vault.create("Templates/Daily.md", "# {{title}}\n{{date:dddd D MMMM}}\n## Note cartacee\n");
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const f = await getOrCreateDailyNote(app as any, DEFAULT_SETTINGS);
	const now = moment();
	assert.equal(f.path, `Journal/${now.format("YYYY/MM/YYYY-MM-DD")}.md`);
	assert.ok(app.vault.getAbstractFileByPath(`Journal/${now.format("YYYY/MM")}`) instanceof TFolder);
	assert.equal(app.vault.text(f.path), `# ${now.format("YYYY-MM-DD")}\n${now.format("dddd D MMMM")}\n## Note cartacee\n`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const again = await getOrCreateDailyNote(app as any, DEFAULT_SETTINGS);
	assert.equal(again, f);
	assert.ok(f instanceof TFile);
});

test("daily: periodic-notes wins over core; fallback when none", () => {
	const app = makeApp({
		core: { enabled: true, options: { folder: "Core" } },
		periodic: { daily: { enabled: true, folder: "Periodic", format: "DD-MM-YYYY", template: "" } },
	});
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	assert.deepEqual(getDailyConfig(app as any, DEFAULT_SETTINGS), {
		folder: "Periodic",
		format: "DD-MM-YYYY",
		template: "",
		source: "periodic-notes",
	});
	const bare = makeApp({ core: { enabled: false, options: {} } });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const c = getDailyConfig(bare as any, { ...DEFAULT_SETTINGS, fallbackFolder: "Daily" });
	assert.equal(c.source, "plugin");
	assert.equal(c.folder, "Daily");
	// core enabled with default (empty) options
	const def = makeApp({ core: { enabled: true, options: {} } });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	assert.deepEqual(getDailyConfig(def as any, DEFAULT_SETTINGS), { folder: "", format: "YYYY-MM-DD", template: "", source: "daily-notes" });
});

(async () => {
	for (const [name, fn] of tests) {
		try {
			await fn();
			passed++;
			console.log(`  ✓ ${name}`);
		} catch (e) {
			console.log(`  ✗ ${name}\n    ${(e as Error).message}`);
			process.exitCode = 1;
		}
	}
	console.log(`\n${passed}/${tests.length} passed`);
})();
