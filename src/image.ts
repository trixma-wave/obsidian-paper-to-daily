import { arrayBufferToBase64 } from "obsidian";

export interface PreparedImage {
	data: ArrayBuffer;
	base64: string;
	mime: string;
	width: number;
	height: number;
	/** Object URL for previews — call revoke() when done. */
	objectUrl: string;
	revoke: () => void;
}

/** Keeps every image under Azure DI free tier (4 MB) and Anthropic (5 MB) limits. */
export const MAX_IMAGE_BYTES = Math.floor(3.8 * 1024 * 1024);

function loadImage(url: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error("Formato immagine non decodificabile"));
		img.src = url;
	});
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("Conversione JPEG fallita"))),
			"image/jpeg",
			quality,
		),
	);
}

/**
 * Downscales to maxSide (long edge), re-encodes as JPEG (applies EXIF orientation,
 * normalises HEIC on iOS) and shrinks quality until it fits MAX_IMAGE_BYTES.
 * If the platform can't decode the file (e.g. HEIC on desktop), the original bytes are used.
 */
export async function prepareImage(file: File, maxSide: number, quality: number): Promise<PreparedImage> {
	const srcUrl = URL.createObjectURL(file);
	try {
		const img = await loadImage(srcUrl);
		const longEdge = Math.max(img.naturalWidth, img.naturalHeight);
		const scale = Math.min(1, maxSide / longEdge);
		const w = Math.max(1, Math.round(img.naturalWidth * scale));
		const h = Math.max(1, Math.round(img.naturalHeight * scale));

		const canvas = document.createElement("canvas");
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Canvas 2D non disponibile");
		ctx.fillStyle = "#ffffff"; // flatten transparent PNGs
		ctx.fillRect(0, 0, w, h);
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(img, 0, 0, w, h);

		let q = quality;
		let blob = await canvasToJpeg(canvas, q);
		while (blob.size > MAX_IMAGE_BYTES && q > 0.45) {
			q -= 0.1;
			blob = await canvasToJpeg(canvas, q);
		}
		if (blob.size > MAX_IMAGE_BYTES) throw new Error("Immagine troppo grande anche dopo la compressione");

		URL.revokeObjectURL(srcUrl);
		const data = await blob.arrayBuffer();
		const objectUrl = URL.createObjectURL(blob);
		return {
			data,
			base64: arrayBufferToBase64(data),
			mime: "image/jpeg",
			width: w,
			height: h,
			objectUrl,
			revoke: () => URL.revokeObjectURL(objectUrl),
		};
	} catch (e) {
		const data = await file.arrayBuffer();
		if (data.byteLength > MAX_IMAGE_BYTES) {
			URL.revokeObjectURL(srcUrl);
			throw e instanceof Error ? e : new Error(String(e));
		}
		return {
			data,
			base64: arrayBufferToBase64(data),
			mime: file.type || "image/jpeg",
			width: 0,
			height: 0,
			objectUrl: srcUrl,
			revoke: () => URL.revokeObjectURL(srcUrl),
		};
	}
}

export function fileExtensionFor(mime: string): string {
	switch (mime) {
		case "image/png":
			return "png";
		case "image/webp":
			return "webp";
		case "image/heic":
		case "image/heif":
			return "heic";
		default:
			return "jpg";
	}
}

/**
 * Smaller JPEG copy for saving in the vault (OCR/LLM still get the full image).
 * maxSide <= 0 keeps the image as sent. Falls back to the original bytes if it can't be decoded.
 */
export async function archiveCopy(
	im: PreparedImage,
	maxSide: number,
	quality: number,
): Promise<{ data: ArrayBuffer; mime: string }> {
	if (maxSide <= 0) return { data: im.data, mime: im.mime };
	try {
		const img = await loadImage(im.objectUrl);
		const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
		const w = Math.max(1, Math.round(img.naturalWidth * scale));
		const h = Math.max(1, Math.round(img.naturalHeight * scale));
		const canvas = document.createElement("canvas");
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Canvas 2D non disponibile");
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, w, h);
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(img, 0, 0, w, h);
		const blob = await canvasToJpeg(canvas, quality);
		if (blob.size >= im.data.byteLength) return { data: im.data, mime: im.mime };
		return { data: await blob.arrayBuffer(), mime: "image/jpeg" };
	} catch {
		return { data: im.data, mime: im.mime };
	}
}
