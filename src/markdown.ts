/** Pure helpers (no Obsidian runtime dependency) — unit-tested. */

const HEADING_RE = /^(#{1,6})\s+\S/;
const FENCE_RE = /^\s*(```|~~~)/;

export function headingLevel(line: string): number {
	const m = line.match(HEADING_RE);
	return m ? m[1].length : 0;
}

function normaliseHeading(line: string): string {
	return line.trim().replace(/\s+#+\s*$/, "").replace(/\s+/g, " ").toLowerCase();
}

/**
 * Inserts `block` at the end of the section introduced by `heading`
 * (before the next heading of the same or higher level, ignoring code blocks).
 * If the heading is missing it is appended at the end of the note.
 * An empty heading appends `block` at the end of the note.
 */
export function insertUnderHeading(content: string, heading: string, block: string): string {
	const body = block.replace(/^\n+|\n+$/g, "");
	const h = heading.trim();

	if (!h) return appendBlock(content, body);

	const lines = content.split("\n");
	const level = headingLevel(h) || 7; // non-heading marker text: section ends at any heading
	const target = normaliseHeading(h);

	let inFence = false;
	let start = -1;
	for (let i = 0; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) inFence = !inFence;
		if (!inFence && normaliseHeading(lines[i]) === target) {
			start = i;
			break;
		}
	}
	if (start === -1) return appendBlock(content, `${h}\n\n${body}`);

	let end = lines.length;
	inFence = false;
	for (let i = start + 1; i < lines.length; i++) {
		if (FENCE_RE.test(lines[i])) inFence = !inFence;
		if (inFence) continue;
		const lvl = headingLevel(lines[i]);
		if (lvl > 0 && lvl <= level) {
			end = i;
			break;
		}
	}

	// trim blank lines at the end of the section
	let insertAt = end;
	while (insertAt > start + 1 && lines[insertAt - 1].trim() === "") insertAt--;

	const before = lines.slice(0, insertAt);
	const after = lines.slice(end);
	const out = [...before, "", ...body.split("\n")];
	if (after.length) out.push("", ...after);
	else out.push("");
	return out.join("\n");
}

function appendBlock(content: string, block: string): string {
	const trimmed = content.replace(/\s+$/, "");
	return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function renderEntry(template: string, vars: Record<string, string>): string {
	const out = template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => (k in vars ? vars[k] : m));
	return out.replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
}

/** Core Daily Notes template variables: {{date}}, {{time}}, {{title}}, {{date:FMT}}, {{time:FMT}}. */
export function applyDailyTemplate(
	template: string,
	title: string,
	fmt: (format: string) => string,
	dateFormat: string,
): string {
	return template
		.replace(/\{\{\s*date\s*:\s*([^}]+?)\s*\}\}/gi, (_m, f: string) => fmt(f))
		.replace(/\{\{\s*time\s*:\s*([^}]+?)\s*\}\}/gi, (_m, f: string) => fmt(f))
		.replace(/\{\{\s*date\s*\}\}/gi, fmt(dateFormat))
		.replace(/\{\{\s*time\s*\}\}/gi, fmt("HH:mm"))
		.replace(/\{\{\s*title\s*\}\}/gi, title);
}

/** 0-based line number where the last occurrence of `needle` starts, or -1. */
export function lineOfLastOccurrence(content: string, needle: string): number {
	const idx = content.lastIndexOf(needle);
	if (idx < 0) return -1;
	return content.slice(0, idx).split("\n").length - 1;
}
