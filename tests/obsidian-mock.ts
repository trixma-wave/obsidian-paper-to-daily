/* Minimal Obsidian API mock for tests (node + browser). */
import momentLib from "moment";

export const moment = momentLib;

export function normalizePath(p: string): string {
	const out = p
		.replace(/\\/g, "/")
		.replace(/[  ]/g, " ")
		.replace(/\/+/g, "/")
		.replace(/^\/|\/$/g, "");
	return out || "/";
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
	const b = new Uint8Array(buf);
	let s = "";
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...Array.from(b.subarray(i, i + 0x8000)));
	return btoa(s);
}

// ── HTTP ───────────────────────────────────────────────
export interface Req {
	url: string;
	method?: string;
	contentType?: string;
	body?: string | ArrayBuffer;
	headers?: Record<string, string>;
	throw?: boolean;
}
export interface FakeRes {
	status: number;
	headers?: Record<string, string>;
	json?: unknown;
	text?: string;
}
export const http: { calls: Req[]; handler: (r: Req) => FakeRes | Promise<FakeRes> } = {
	calls: [],
	handler: () => {
		throw new Error("no http handler");
	},
};
export async function requestUrl(r: Req) {
	http.calls.push(r);
	const res = await http.handler(r);
	return {
		status: res.status,
		headers: res.headers ?? {},
		json: res.json,
		text: res.text ?? (res.json !== undefined ? JSON.stringify(res.json) : ""),
		arrayBuffer: new ArrayBuffer(0),
	};
}

// ── Files ──────────────────────────────────────────────
export class TAbstractFile {
	name: string;
	constructor(public path: string) {
		this.name = path.split("/").pop() ?? path;
	}
}
export class TFile extends TAbstractFile {
	get basename() {
		return this.name.replace(/\.[^.]+$/, "");
	}
	get extension() {
		return this.name.split(".").pop() ?? "";
	}
}
export class TFolder extends TAbstractFile {}

export const Platform = { isMobile: false, isMobileApp: false, isDesktop: true };

export const notices: string[] = [];
export class Notice {
	constructor(public msg: string, _t?: number) {
		notices.push(msg);
	}
	setMessage(m: string) {
		this.msg = m;
		notices.push(m);
		return this;
	}
	hide() {}
}

// ── DOM helpers (Obsidian augments HTMLElement) ────────
type ElOpts = { cls?: string | string[]; text?: string; attr?: Record<string, string | number> } | string;
function applyOpts(el: HTMLElement, o?: ElOpts) {
	if (!o) return;
	if (typeof o === "string") {
		el.className = o;
		return;
	}
	if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
	if (o.text) el.textContent = o.text;
	if (o.attr) for (const k of Object.keys(o.attr)) el.setAttribute(k, String(o.attr[k]));
}
if (typeof HTMLElement !== "undefined") {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const P = HTMLElement.prototype as any;
	P.createEl = function (tag: string, o?: ElOpts) {
		const el = document.createElement(tag);
		applyOpts(el, o);
		this.appendChild(el);
		return el;
	};
	P.createDiv = function (o?: ElOpts) {
		return this.createEl("div", o);
	};
	P.addClass = function (...c: string[]) {
		this.classList.add(...c);
	};
	P.hasClass = function (c: string) {
		return this.classList.contains(c);
	};
	P.toggleClass = function (c: string, v: boolean) {
		this.classList.toggle(c, v);
	};
	P.empty = function () {
		this.innerHTML = "";
	};
}

// ── UI classes ─────────────────────────────────────────
export class Modal {
	modalEl: HTMLElement;
	contentEl: HTMLElement;
	titleEl: HTMLElement;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	constructor(public app: any) {
		this.modalEl = document.createElement("div");
		this.modalEl.className = "modal";
		this.titleEl = document.createElement("h2");
		this.contentEl = document.createElement("div");
		this.modalEl.append(this.titleEl, this.contentEl);
	}
	setTitle(t: string) {
		this.titleEl.textContent = t;
		return this;
	}
	open() {
		document.body.appendChild(this.modalEl);
		this.onOpen();
	}
	close() {
		this.modalEl.remove();
		this.onClose();
	}
	onOpen() {}
	onClose() {}
}
class ButtonComponent {
	buttonEl: HTMLButtonElement;
	constructor(parent: HTMLElement) {
		this.buttonEl = document.createElement("button");
		parent.appendChild(this.buttonEl);
	}
	setButtonText(t: string) {
		this.buttonEl.textContent = t;
		return this;
	}
	setCta() {
		this.buttonEl.classList.add("mod-cta");
		return this;
	}
	onClick(f: () => void) {
		this.buttonEl.addEventListener("click", f);
		return this;
	}
}
export class Setting {
	settingEl: HTMLElement;
	constructor(containerEl: HTMLElement) {
		this.settingEl = document.createElement("div");
		containerEl.appendChild(this.settingEl);
	}
	addButton(cb: (b: ButtonComponent) => void) {
		cb(new ButtonComponent(this.settingEl));
		return this;
	}
}
export class PluginSettingTab {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	constructor(public app: any, public plugin: any) {}
}
export class SecretComponent {}
export class Plugin {
	data: unknown = null;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	constructor(public app: any, public manifest: any) {}
	async loadData() {
		return this.data;
	}
	async saveData(d: unknown) {
		this.data = d;
	}
	addRibbonIcon() {}
	addCommand() {}
	addSettingTab() {}
}

// ── Fake App ───────────────────────────────────────────
export class FakeVault {
	files = new Map<string, TAbstractFile>();
	contents = new Map<string, string | ArrayBuffer>();
	getAbstractFileByPath(p: string) {
		return this.files.get(p) ?? null;
	}
	private checkParent(p: string) {
		if (!p.includes("/")) return;
		const parent = p.slice(0, p.lastIndexOf("/"));
		if (!(this.files.get(parent) instanceof TFolder)) throw new Error(`parent folder missing: ${parent}`);
	}
	async createFolder(p: string) {
		if (this.files.has(p)) throw new Error(`exists: ${p}`);
		this.checkParent(p);
		const f = new TFolder(p);
		this.files.set(p, f);
		return f;
	}
	async create(p: string, c: string) {
		if (this.files.has(p)) throw new Error(`exists: ${p}`);
		this.checkParent(p);
		const f = new TFile(p);
		this.files.set(p, f);
		this.contents.set(p, c);
		return f;
	}
	async createBinary(p: string, d: ArrayBuffer) {
		if (this.files.has(p)) throw new Error(`exists: ${p}`);
		this.checkParent(p);
		const f = new TFile(p);
		this.files.set(p, f);
		this.contents.set(p, d);
		return f;
	}
	async read(f: TFile) {
		return this.contents.get(f.path) as string;
	}
	async process(f: TFile, fn: (s: string) => string) {
		const out = fn(this.contents.get(f.path) as string);
		this.contents.set(f.path, out);
		return out;
	}
	text(p: string) {
		return this.contents.get(p) as string;
	}
}

export function makeApp(opts: {
	secrets?: Record<string, string>;
	core?: { enabled: boolean; options: Record<string, string> };
	periodic?: { daily: Record<string, unknown> };
	attachmentFolder?: string;
}) {
	const vault = new FakeVault();
	const opened: { path: string; line?: number }[] = [];
	const app = {
		vault,
		secretStorage: {
			getSecret: (id: string) => opts.secrets?.[id] ?? null,
		},
		internalPlugins: {
			getPluginById: (id: string) =>
				id === "daily-notes" && opts.core ? { enabled: opts.core.enabled, instance: { options: opts.core.options } } : null,
		},
		plugins: {
			getPlugin: (id: string) => (id === "periodic-notes" && opts.periodic ? { settings: opts.periodic } : null),
		},
		fileManager: {
			getAvailablePathForAttachment: async (filename: string) =>
				opts.attachmentFolder ? `${opts.attachmentFolder}/${filename}` : filename,
		},
		metadataCache: {
			fileToLinktext: (f: TFile) => f.name,
			getFirstLinkpathDest: (link: string) => {
				for (const f of vault.files.values()) if (f instanceof TFile && f.basename === link.split("/").pop()) return f;
				return null;
			},
		},
		workspace: {
			getLeaf: () => ({
				openFile: async (f: TFile, st?: { eState?: { line?: number } }) => opened.push({ path: f.path, line: st?.eState?.line }),
			}),
		},
		opened,
	};
	return app;
}
