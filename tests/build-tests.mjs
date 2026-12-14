import esbuild from "esbuild";
import path from "path";

const mock = path.resolve("tests/obsidian-mock.ts");
const alias = {
	name: "obsidian-mock",
	setup(b) {
		b.onResolve({ filter: /^obsidian$/ }, () => ({ path: mock }));
	},
};

await esbuild.build({
	entryPoints: ["tests/unit.test.ts"],
	bundle: true,
	platform: "node",
	format: "cjs",
	outfile: "tests/out/unit.test.cjs",
	plugins: [alias],
	logLevel: "warning",
});

await esbuild.build({
	entryPoints: ["tests/e2e.entry.ts"],
	bundle: true,
	platform: "browser",
	format: "iife",
	outfile: "tests/out/e2e.js",
	plugins: [alias],
	logLevel: "warning",
});

import fs from "fs";
fs.writeFileSync(
	"tests/out/e2e.html",
	'<!doctype html><html><head><meta charset="utf-8"></head><body><script src="e2e.js"></script></body></html>\n',
);
