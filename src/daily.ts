import { App, moment, normalizePath, TFile, TFolder } from "obsidian";
import { applyDailyTemplate } from "./markdown";
import { PaperToDailySettings } from "./settings";

export interface DailyConfig {
	folder: string;
	format: string;
	template: string;
	source: "periodic-notes" | "daily-notes" | "plugin";
}

interface PeriodicDailySettings {
	enabled?: boolean;
	folder?: string;
	format?: string;
	template?: string;
}

/** Reads Periodic Notes → core Daily Notes → plugin fallback, in that order. */
export function getDailyConfig(app: App, s: PaperToDailySettings): DailyConfig {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const anyApp = app as any;

	const periodic = anyApp.plugins?.getPlugin?.("periodic-notes");
	const pDaily: PeriodicDailySettings | undefined = periodic?.settings?.daily;
	if (periodic && pDaily?.enabled) {
		return {
			folder: pDaily.folder ?? "",
			format: pDaily.format || "YYYY-MM-DD",
			template: pDaily.template ?? "",
			source: "periodic-notes",
		};
	}

	const core = anyApp.internalPlugins?.getPluginById?.("daily-notes");
	if (core?.enabled) {
		const o = core.instance?.options ?? {};
		return {
			folder: o.folder ?? "",
			format: o.format || "YYYY-MM-DD",
			template: o.template ?? "",
			source: "daily-notes",
		};
	}

	return { folder: s.fallbackFolder, format: s.fallbackFormat || "YYYY-MM-DD", template: "", source: "plugin" };
}

export async function ensureFolder(app: App, folderPath: string): Promise<void> {
	if (!folderPath || folderPath === "/") return;
	const parts = normalizePath(folderPath).split("/");
	let current = "";
	for (const p of parts) {
		current = current ? `${current}/${p}` : p;
		const existing = app.vault.getAbstractFileByPath(current);
		if (!existing) await app.vault.createFolder(current);
		else if (!(existing instanceof TFolder)) throw new Error(`"${current}" esiste ma non è una cartella`);
	}
}

async function readTemplate(app: App, templatePath: string): Promise<string> {
	const t = templatePath.trim();
	if (!t) return "";
	const withExt = t.endsWith(".md") ? t : `${t}.md`;
	const file =
		app.vault.getAbstractFileByPath(normalizePath(withExt)) ??
		app.metadataCache.getFirstLinkpathDest(t, "");
	if (file instanceof TFile) return app.vault.read(file);
	return "";
}

export async function getOrCreateDailyNote(app: App, s: PaperToDailySettings): Promise<TFile> {
	const cfg = getDailyConfig(app, s);
	const now = moment();
	const name = now.format(cfg.format);
	const path = normalizePath(cfg.folder ? `${cfg.folder}/${name}.md` : `${name}.md`);

	const existing = app.vault.getAbstractFileByPath(path);
	if (existing instanceof TFile) return existing;

	const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
	await ensureFolder(app, dir);

	const raw = await readTemplate(app, cfg.template);
	const title = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
	const content = raw ? applyDailyTemplate(raw, title, (f) => now.format(f), cfg.format) : "";
	return app.vault.create(path, content);
}
