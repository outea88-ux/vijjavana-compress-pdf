// Vijjavana Compress PDF — mesin kompres PDF ke ukuran target.
// Port dari kompres_pdf.py (versi desktop) ke MuPDF.js (WebAssembly).
// Berjalan di Web Worker (browser) maupun Node (untuk pengujian); modul mupdf
// diberikan oleh pemanggil sehingga file ini tidak bergantung pada lingkungan.
//
// Developed by Herman, M.Pd. | 2026 — Lisensi: AGPL-3.0-or-later.

export const DPI_STEPS = [300, 250, 200, 170, 150, 130, 115, 100, 85, 72, 60, 50];
export const MAX_QUALITY = 90;
const PAPER_LONG_SIDE_IN = 14.0;   // ukuran tampil gambar dibatasi sisi panjang kertas legal
const MIN_PIXELS = 120000;         // gambar kecil (ikon, logo) tidak disentuh
const SAMPLE_COUNT = 12;           // perkiraan ukuran memakai 12 gambar terbesar
const LAST_RESORT_Q = [40, 35, 30, 25, 20];
const MAX_ATTEMPTS = 5;
const SAVE_OPTIONS = "garbage=4,compress,clean,objstms";

export class CompressError extends Error {
	constructor(code, message) {
		super(message || code);
		this.code = code;
	}
}

export function minQuality(dpi) {
	if (dpi >= 200) return 70;
	if (dpi >= 150) return 60;
	return 45;
}

/** Ringkasan kualitas gambar dalam bahasa awam. */
export function qualityLevel(dpi, q) {
	if (dpi >= 150 && q >= 60) return "Tinggi";
	if (dpi >= 100 && q >= 45) return "Baik";
	if (dpi >= 72 && q >= 35) return "Cukup";
	return "Rendah";
}

export function isPdfHeader(bytes) {
	// Header %PDF boleh didahului sedikit sampah (diizinkan pembaca PDF umum).
	const n = Math.min(bytes.length - 4, 1024);
	for (let i = 0; i <= n; i++) {
		if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46) return true;
	}
	return false;
}

// ---------------------------------------------------------------- utilitas

async function deflate(bytes) {
	const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function nameList(obj) {
	if (!obj || obj.isNull()) return [];
	if (obj.isName()) return [obj.asName()];
	if (obj.isArray()) {
		const out = [];
		for (let i = 0; i < obj.length; i++) {
			const v = obj.get(i);
			if (v.isName()) out.push(v.asName());
		}
		return out;
	}
	return [];
}

function num(obj, fallback = 0) {
	return obj && obj.isNumber() ? obj.asNumber() : fallback;
}

/** Bobot rata-rata area untuk mengecilkan srcLen -> dstLen (dstLen <= srcLen). */
function areaWeights(srcLen, dstLen) {
	const scale = srcLen / dstLen;
	const start = new Int32Array(dstLen);
	const count = new Int32Array(dstLen);
	const offset = new Int32Array(dstLen);
	const weights = [];
	for (let i = 0; i < dstLen; i++) {
		const x0 = i * scale, x1 = Math.min(srcLen, (i + 1) * scale);
		const s0 = Math.floor(x0), s1 = Math.min(srcLen - 1, Math.ceil(x1) - 1);
		start[i] = s0;
		count[i] = s1 - s0 + 1;
		offset[i] = weights.length;
		for (let s = s0; s <= s1; s++) {
			const overlap = Math.min(s + 1, x1) - Math.max(s, x0);
			weights.push(overlap / scale);
		}
	}
	return { start, count, offset, w: Float32Array.from(weights) };
}

function halve(src, sw, sh, n) {
	const dw = sw >> 1, dh = sh >> 1, rowS = sw * n, rowD = dw * n;
	const out = new Uint8ClampedArray(dw * dh * n);
	for (let y = 0; y < dh; y++) {
		const r0 = 2 * y * rowS, r1 = r0 + rowS, d = y * rowD;
		for (let x = 0; x < dw; x++) {
			const s = 2 * x * n, o = d + x * n;
			for (let c = 0; c < n; c++) {
				out[o + c] = (src[r0 + s + c] + src[r0 + s + n + c] + src[r1 + s + c] + src[r1 + s + n + c] + 2) >> 2;
			}
		}
	}
	return out;
}

/**
 * Perkecil gambar (n kanal, 8 bit) dengan rata-rata area — setara kualitasnya
 * dengan LANCZOS untuk pengecilan foto, dan tidak pernah memperbesar.
 */
export function resizeArea(src, sw, sh, n, dw, dh) {
	dw = Math.min(dw, sw);
	dh = Math.min(dh, sh);
	if (dw === sw && dh === sh) return src;
	// Selama masih bisa diperkecil 2x, pakai rata-rata blok 2x2 (cepat & tetap anti-aliasing).
	while (sw >= dw * 2 && sh >= dh * 2) {
		src = halve(src, sw, sh, n);
		sw >>= 1;
		sh >>= 1;
	}
	if (dw === sw && dh === sh) return src;
	// Pass horizontal (sw -> dw) lalu vertikal (sh -> dh).
	const hx = areaWeights(sw, dw);
	const tmp = new Uint8ClampedArray(dw * sh * n);
	for (let y = 0; y < sh; y++) {
		const rowS = y * sw * n, rowD = y * dw * n;
		for (let x = 0; x < dw; x++) {
			const s0 = hx.start[x], cnt = hx.count[x], off = hx.offset[x];
			for (let c = 0; c < n; c++) {
				let acc = 0;
				for (let k = 0; k < cnt; k++) acc += src[rowS + (s0 + k) * n + c] * hx.w[off + k];
				tmp[rowD + x * n + c] = acc;
			}
		}
	}
	const vy = areaWeights(sh, dh);
	const dst = new Uint8ClampedArray(dw * dh * n);
	const rowLen = dw * n;
	const acc = new Float32Array(rowLen);
	for (let y = 0; y < dh; y++) {
		acc.fill(0);
		const s0 = vy.start[y], cnt = vy.count[y], off = vy.offset[y];
		for (let k = 0; k < cnt; k++) {
			const wgt = vy.w[off + k], row = (s0 + k) * rowLen;
			for (let i = 0; i < rowLen; i++) acc[i] += tmp[row + i] * wgt;
		}
		dst.set(acc, y * rowLen);
	}
	return dst;
}

// ---------------------------------------------------------------- dokumen

function openPdf(mupdf, bytes) {
	let doc;
	try {
		doc = mupdf.Document.openDocument(bytes, "application/pdf");
	} catch (e) {
		throw new CompressError("invalid", String(e && e.message || e));
	}
	if (doc.needsPassword()) {
		doc.destroy();
		throw new CompressError("encrypted");
	}
	const pdf = doc.asPDF();
	if (!pdf) {
		doc.destroy();
		throw new CompressError("invalid");
	}
	return pdf;
}

/**
 * Hapus metadata: kamus Info (judul, penulis, aplikasi pembuat, tanggal) dan semua
 * XMP /Metadata serta /PieceInfo di objek mana pun. Stream yang jadi yatim dibuang saat simpan.
 */
function stripMetadata(doc) {
	doc.getTrailer().delete("Info");
	const total = doc.countObjects();
	for (let n = 1; n < total; n++) {
		try {
			const obj = doc.newIndirect(n);
			if (!obj.isDictionary()) continue;
			obj.delete("Metadata");
			obj.delete("PieceInfo");
		} catch (e) { /* objek rusak dilewati */ }
	}
}

/** Simpan tanpa mengubah isi (hanya metadata dibuang), untuk file yang sudah di bawah target. */
function stripOnly(mupdf, input) {
	const doc = openPdf(mupdf, input);
	try {
		stripMetadata(doc);
		const buf = doc.saveToBuffer("garbage=4,compress,objstms");
		try {
			return buf.asUint8Array().slice();
		} finally {
			buf.destroy();
		}
	} finally {
		doc.destroy();
	}
}

/** Bersihkan struktur PDF (objek tak terpakai, font, stream) lalu kembalikan byte-nya. */
function finish(doc) {
	try { doc.subsetFonts(); } catch (e) { /* font yang tidak bisa di-subset dibiarkan */ }
	const buf = doc.saveToBuffer(SAVE_OPTIONS);
	try {
		return buf.asUint8Array().slice();
	} finally {
		buf.destroy();
	}
}

/**
 * Ambil piksel gambar sebagai Gray (1 kanal) atau RGB (3 kanal) tanpa alpha,
 * langsung diperkecil ke paling besar fitW x fitH (aspek mengikuti argumen).
 * Resolusi penuh tidak pernah disalin ke memori JS bila tidak perlu.
 */
function decodeImage(mupdf, doc, objNum, fit, wantGrayOnly = false) {
	const ref = doc.newIndirect(objNum);
	const img = doc.loadImage(ref);
	let pix = img.toPixmap();
	try {
		const cs = pix.getColorSpace();
		const alpha = pix.getAlpha() ? 1 : 0;
		let gray = !!cs && cs.isGray();
		const usable = cs && (cs.isGray() || (!wantGrayOnly && cs.isRGB()));
		if (!usable) {
			const target = wantGrayOnly ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
			const conv = pix.convertToColorSpace(target, !!alpha);
			pix.destroy();
			pix = conv;
			gray = wantGrayOnly;
		}
		const w = pix.getWidth(), h = pix.getHeight(), n = gray ? 1 : 3;
		const stride = pix.getStride();
		const view = pix.getPixels();
		const dw = fit ? Math.min(w, fit[0]) : w, dh = fit ? Math.min(h, fit[1]) : h;
		let packed;
		if (alpha) {
			// Piksel MuPDF dengan alpha bersifat premultiplied: kembalikan warnanya, buang alpha
			// (transparansi tetap dibawa oleh SMask yang ditulis terpisah).
			packed = new Uint8ClampedArray(w * h * n);
			for (let y = 0; y < h; y++) {
				let s = y * stride, d = y * w * n;
				for (let x = 0; x < w; x++, s += n + 1, d += n) {
					const a = view[s + n];
					for (let c = 0; c < n; c++) packed[d + c] = a === 0 ? 255 : a === 255 ? view[s + c] : (view[s + c] * 255) / a;
				}
			}
		} else if (stride === w * n) {
			packed = view.subarray(0, w * h * n);
		} else {
			packed = new Uint8ClampedArray(w * h * n);
			for (let y = 0; y < h; y++) packed.set(view.subarray(y * stride, y * stride + w * n), y * w * n);
		}
		const pixels = dw === w && dh === h
			? (packed.buffer === view.buffer ? packed.slice() : packed)
			: resizeArea(packed, w, h, n, dw, dh);
		return { w: dw, h: dh, n, gray, pixels };
	} finally {
		pix.destroy();
		img.destroy();
	}
}

function encodeJPEG(mupdf, pixels, w, h, n, quality) {
	const cs = n === 1 ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
	const pix = new mupdf.Pixmap(cs, [0, 0, w, h], false);
	try {
		const stride = pix.getStride();
		const view = pix.getPixels();
		if (stride === w * n) view.set(pixels);
		else for (let y = 0; y < h; y++) view.set(pixels.subarray(y * w * n, (y + 1) * w * n), y * stride);
		return pix.asJPEG(quality, false);
	} finally {
		pix.destroy();
	}
}

/** Satu gambar di PDF yang akan dikompres ulang, beserta mask transparansinya. */
class Picture {
	constructor(info) {
		Object.assign(this, info); // num, smask, width, height, displayIn, maskLen, maskShare, origLen
		this._master = null;       // piksel induk untuk perkiraan (ukuran terbesar yang diminta)
		this._masterFor = null;
		this._est = null;          // piksel pada ukuran perkiraan terakhir
		this._costs = new Map();
		this._maskLens = new Map();
	}

	/** Ukuran piksel baru untuk dpi ini; tidak pernah memperbesar gambar. */
	sizeFor(dpi) {
		let scale = Math.min(1, (dpi * this.displayIn) / Math.max(this.width, this.height));
		if (scale > 0.92) scale = 1; // pengecilan tipis tidak sebanding dengan turunnya kualitas
		return [Math.max(1, Math.round(this.width * scale)), Math.max(1, Math.round(this.height * scale))];
	}

	/** Dekode gambar (dan mask) langsung ke ukuran w x h. */
	decode(mupdf, doc, w, h) {
		const base = decodeImage(mupdf, doc, this.num, [w, h]);
		base.mask = this.smask ? decodeImage(mupdf, doc, this.smask, [w, h], true) : null;
		return base;
	}

	static shrink(src, w, h) {
		w = Math.min(w, src.w);
		h = Math.min(h, src.h);
		if (w === src.w && h === src.h) return src;
		const out = { w, h, n: src.n, gray: src.gray, pixels: resizeArea(src.pixels, src.w, src.h, src.n, w, h), mask: null };
		if (src.mask) {
			const mw = Math.min(src.mask.w, w), mh = Math.min(src.mask.h, h);
			out.mask = { w: mw, h: mh, n: 1, pixels: resizeArea(src.mask.pixels, src.mask.w, src.mask.h, 1, mw, mh) };
		}
		return out;
	}

	/** Perkiraan jumlah byte gambar (dan mask) pada dpi/kualitas tertentu. */
	async cost(ctx, dpi, q) {
		const [w, h] = this.sizeFor(dpi);
		const key = `${w}x${h}@${q}`;
		if (this._costs.has(key)) return this._costs.get(key);
		// Induk = hasil dekode pada ukuran terbesar yang diminta; ukuran lain dibuat langsung
		// dari induk dalam satu langkah (bukan berantai) agar tidak makin buram.
		if (!this._master || w > this._masterFor[0] || h > this._masterFor[1]) {
			this._master = this.decode(ctx.mupdf, ctx.doc, w, h);
			this._masterFor = [w, h];
			this._est = this._master;
		} else if (this._est.w !== Math.min(w, this._master.w) || this._est.h !== Math.min(h, this._master.h)) {
			this._est = Picture.shrink(this._master, w, h);
		}
		const est = this._est;
		let total = encodeJPEG(ctx.mupdf, est.pixels, est.w, est.h, est.n, q).length;
		if (est.mask) {
			const mk = `${est.w}x${est.h}`;
			if (!this._maskLens.has(mk)) this._maskLens.set(mk, (await deflate(est.mask.pixels)).length);
			// mask asli dipakai bila lebih hemat; mask bersama dibagi rata
			total += Math.min(this.maskLen, this._maskLens.get(mk)) / this.maskShare;
		}
		if (w === this.width && h === this.height && this.origLen <= total) total = this.origLen;
		this._costs.set(key, total);
		ctx.tick();
		return total;
	}

	releaseEstimate() {
		this._est = null;
		this._master = null;
	}

	/**
	 * Hasil akhir untuk ditulis ke PDF, atau null bila gambar asli lebih hemat.
	 * maskDone = mask bersama sudah ditulis oleh gambar lain di dokumen ini.
	 */
	async encodeFinal(mupdf, doc, dpi, q, maskDone = false) {
		const [tw, th] = this.sizeFor(dpi);
		// Induk dari tahap perkiraan dipakai ulang bila ukurannya sama (hemat satu kali dekode).
		const reuse = this._master && this._masterFor[0] === tw && this._masterFor[1] === th;
		const src = reuse ? this._master : this.decode(mupdf, doc, tw, th);
		const jpeg = encodeJPEG(mupdf, src.pixels, src.w, src.h, src.n, q);
		let mask = src.mask && !maskDone ? await deflate(src.mask.pixels) : null;
		if (mask && this.maskLen <= mask.length) mask = null; // mask asli lebih hemat: biarkan apa adanya
		const total = jpeg.length + (mask ? mask.length : this.maskLen) / this.maskShare;
		if (tw === this.width && th === this.height && this.origLen <= total) return null;
		return { w: src.w, h: src.h, gray: src.gray, jpeg, mask, mw: src.mask?.w, mh: src.mask?.h };
	}
}

/** Ukuran tampil (inci, sisi panjang) tiap gambar di halaman, dikelompokkan per dimensi piksel. */
function measureDisplay(mupdf, doc) {
	const byDims = new Map();
	let pageMaxIn = 0;
	const pages = doc.countPages();
	for (let i = 0; i < pages; i++) {
		const page = doc.loadPage(i);
		const b = page.getBounds();
		pageMaxIn = Math.max(pageMaxIn, Math.min(PAPER_LONG_SIDE_IN, Math.max(b[2] - b[0], b[3] - b[1]) / 72));
		const dev = new mupdf.Device({
			fillImage(image, ctm) {
				const wPt = Math.hypot(ctm[0], ctm[1]), hPt = Math.hypot(ctm[2], ctm[3]);
				const inch = Math.min(PAPER_LONG_SIDE_IN, Math.max(wPt, hPt) / 72);
				const key = image.getWidth() + "x" + image.getHeight();
				byDims.set(key, Math.max(byDims.get(key) || 0, inch));
			},
		});
		try {
			page.run(dev, mupdf.Matrix.identity);
		} catch (e) {
			/* halaman rusak: pakai ukuran halaman sebagai cadangan */
		} finally {
			try { dev.close(); } catch (e) { /* sudah tertutup */ }
			dev.destroy();
			page.destroy();
		}
	}
	return { byDims, pageMaxIn: pageMaxIn || 11.69 };
}

/** Kumpulkan gambar foto/scan yang layak dikompres ulang. */
function findPictures(mupdf, doc) {
	const total = doc.countObjects();
	const images = [];
	const smaskUse = new Map();
	for (let n = 1; n < total; n++) {
		let obj;
		try {
			obj = doc.newIndirect(n);
			if (!obj.isStream()) continue;
			const sub = obj.get("Subtype");
			if (!sub.isName() || sub.asName() !== "Image") continue;
		} catch (e) {
			continue;
		}
		const sm = obj.get("SMask");
		const smask = sm.isIndirect() ? sm.asIndirect() : 0;
		if (smask) smaskUse.set(smask, (smaskUse.get(smask) || 0) + 1);
		images.push({ n, obj, smask });
	}
	const maskNums = new Set(smaskUse.keys());
	const candidates = [];
	for (const { n, obj, smask } of images) {
		if (maskNums.has(n)) continue;                                   // objek ini sendiri sebuah mask
		const im = obj.get("ImageMask");
		if (im.isBoolean() && im.asBoolean()) continue;                  // stencil mask
		const filters = nameList(obj.get("Filter"));
		if (filters.some((f) => f.includes("JBIG2") || f.includes("CCITT"))) continue; // scan hitam-putih
		if (num(obj.get("BitsPerComponent"), 8) === 1) continue;          // 1-bit: JPEG justru lebih besar
		if (obj.get("Mask").isArray()) continue;                          // color-key mask butuh nilai piksel persis
		if (num(obj.get("SMaskInData")) > 0) continue;                    // alpha di dalam JPX
		const width = num(obj.get("Width")), height = num(obj.get("Height"));
		if (width * height < MIN_PIXELS) continue;
		const baseLen = num(obj.get("Length"));
		const maskLen = smask ? num(doc.newIndirect(smask).get("Length")) : 0;
		// Mask yang dipakai bersama beberapa gambar ditulis sekali; biayanya dibagi rata.
		const maskShare = smask ? smaskUse.get(smask) : 1;
		candidates.push({ num: n, smask, width, height, maskLen, maskShare, origLen: baseLen + maskLen / maskShare });
	}
	if (!candidates.length) return [];
	const { byDims, pageMaxIn } = measureDisplay(mupdf, doc);
	return candidates.map((c) => new Picture({
		...c,
		displayIn: byDims.get(c.width + "x" + c.height) || pageMaxIn,
	}));
}

function writePicture(doc, pic, enc) {
	const obj = doc.newIndirect(pic.num);
	obj.writeRawStream(enc.jpeg);
	obj.put("Filter", "DCTDecode");
	obj.delete("DecodeParms");
	obj.delete("Decode");
	obj.put("Width", enc.w);
	obj.put("Height", enc.h);
	obj.put("BitsPerComponent", 8);
	obj.put("ColorSpace", enc.gray ? "DeviceGray" : "DeviceRGB");
	if (enc.mask) {
		const m = doc.newIndirect(pic.smask);
		m.writeRawStream(enc.mask);
		m.put("Filter", "FlateDecode");
		m.delete("DecodeParms");
		m.delete("Decode");
		m.put("Width", enc.mw);
		m.put("Height", enc.mh);
		m.put("BitsPerComponent", 8);
		m.put("ColorSpace", "DeviceGray");
	}
}

/** Cari dpi setinggi mungkin, lalu kualitas setinggi mungkin, yang muat di bawah target. */
async function chooseSettings(ctx, pictures, overhead, limit) {
	const budget = (limit - overhead) * 0.97;
	const sorted = [...pictures].sort((a, b) => b.width * b.height - a.width * a.height);
	const samples = sorted.slice(0, SAMPLE_COUNT);
	const px = (list) => list.reduce((s, p) => s + p.width * p.height, 0);
	const factor = Math.max(1, px(pictures) / px(samples));
	const fits = async (dpi, q) => {
		if (budget <= 0) return false;
		let total = 0;
		for (const p of samples) {
			total += await p.cost(ctx, dpi, q);
			if (total * factor > budget) return false;
		}
		return true;
	};
	for (const dpi of DPI_STEPS) {
		const qmin = minQuality(dpi);
		if (!(await fits(dpi, qmin))) continue;
		if (await fits(dpi, MAX_QUALITY)) return { dpi, q: MAX_QUALITY };
		let lo = qmin, hi = MAX_QUALITY;
		while (hi - lo > 2) {
			const mid = Math.round((lo + hi) / 2);
			if (await fits(dpi, mid)) lo = mid;
			else hi = mid;
		}
		return { dpi, q: lo };
	}
	const last = DPI_STEPS[DPI_STEPS.length - 1];
	for (const q of LAST_RESORT_Q) if (await fits(last, q)) return { dpi: last, q };
	return { dpi: last, q: LAST_RESORT_Q[LAST_RESORT_Q.length - 1] };
}

/** Pengaturan satu langkah lebih rendah dari (dpi, q). */
function stepDown(dpi, q) {
	const qmin = minQuality(dpi);
	if (q - 5 >= qmin) return { dpi, q: q - 5 };
	const i = DPI_STEPS.indexOf(dpi);
	if (i >= 0 && i < DPI_STEPS.length - 1) return { dpi: DPI_STEPS[i + 1], q };
	const lower = LAST_RESORT_Q.find((x) => x < q);
	return lower ? { dpi, q: lower } : null;
}

/**
 * Kompres PDF sampai di bawah targetKB (1 KB = 1000 byte).
 * Mengembalikan { bytes, ok, level, info, dpi?, q?, note, meta } dengan kualitas terbaik di bawah target.
 * onProgress({ phase, pct }) dipanggil berkala.
 * options.stripMeta = true: hapus metadata (penulis, aplikasi pembuat, tanggal, XMP) dari hasil;
 * hasil.meta = true menandakan metadata sudah dihapus.
 */
export async function compressPdf(mupdf, input, targetKB, onProgress = () => {}, options = {}) {
	const stripMeta = !!options.stripMeta;
	const limit = Math.floor(targetKB * 1000);
	if (!(limit > 0)) throw new CompressError("bad_target");
	if (!isPdfHeader(input)) throw new CompressError("not_pdf");
	if (input.length <= limit) {
		if (!stripMeta) {
			return { bytes: input, ok: true, level: "Asli", note: "unchanged", info: "sudah di bawah target, tidak diubah", meta: false };
		}
		const stripped = stripOnly(mupdf, input);
		if (stripped.length <= limit) {
			return { bytes: stripped, ok: true, level: "Asli", note: "meta_only", info: "sudah di bawah target, hanya metadata dihapus", meta: true };
		}
		// (sangat jarang) simpan ulang justru melewati target: lanjut kompres seperti biasa
	}
	const done = (r) => ({ ...r, meta: stripMeta });

	onProgress({ phase: "read", pct: 2 });
	const first = openPdf(mupdf, input);
	let cleaned;
	try {
		if (stripMeta) stripMetadata(first);
		cleaned = finish(first);
	} finally {
		first.destroy();
	}
	if (!stripMeta && cleaned.length > input.length) cleaned = input; // file asli masih berisi metadata: tak dipakai bila diminta hapus
	if (cleaned.length <= limit) {
		return done({ bytes: cleaned, ok: true, level: "Asli", note: "structure", info: "tanpa mengubah gambar" });
	}

	onProgress({ phase: "analyze", pct: 6 });
	const base = openPdf(mupdf, cleaned);
	try {
		const pictures = findPictures(mupdf, base);
		if (!pictures.length) {
			return done({ bytes: cleaned, ok: false, level: "Asli", note: "no_images", info: "tidak ada gambar yang bisa dikecilkan lagi" });
		}
		const imageBytes = pictures.reduce((s, p) => s + p.origLen, 0);
		const overhead = Math.max(0, cleaned.length - imageBytes);

		let ticks = 0;
		const ctx = {
			mupdf, doc: base,
			tick() { ticks++; onProgress({ phase: "search", pct: Math.min(40, 10 + ticks * 0.5) }); },
		};

		let best = { bytes: cleaned, dpi: 0, q: 0 };
		const tried = new Set();
		let budgetLimit = limit;
		let setting = null;
		for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
			setting = await chooseSettings(ctx, pictures, overhead, budgetLimit);
			while (setting && tried.has(setting.dpi + ":" + setting.q)) setting = stepDown(setting.dpi, setting.q);
			if (!setting) break;
			tried.add(setting.dpi + ":" + setting.q);

			const work = openPdf(mupdf, cleaned);
			const masksWritten = new Set();
			let out;
			try {
				for (let i = 0; i < pictures.length; i++) {
					onProgress({ phase: "apply", pct: 40 + Math.round((55 * i) / pictures.length), done: i, total: pictures.length });
					const pic = pictures[i];
					const enc = await pic.encodeFinal(mupdf, work, setting.dpi, setting.q, masksWritten.has(pic.smask));
					if (enc) {
						writePicture(work, pic, enc);
						if (enc.mask) masksWritten.add(pic.smask);
					}
				}
				onProgress({ phase: "save", pct: 96 });
				out = finish(work);
			} finally {
				work.destroy();
			}
			if (out.length < best.bytes.length) best = { bytes: out, dpi: setting.dpi, q: setting.q };
			if (out.length <= limit) break;
			// Perkiraan meleset: perketat anggaran sebanding dengan kelebihannya, lalu coba lagi.
			budgetLimit = budgetLimit * (limit / out.length) * 0.98;
		}
		pictures.forEach((p) => p.releaseEstimate());

		const ok = best.bytes.length <= limit;
		if (!best.dpi) {
			return done({ bytes: best.bytes, ok, level: "Asli", note: "no_gain", info: "gambar tidak bisa dikecilkan lagi" });
		}
		return done({
			bytes: best.bytes, ok,
			level: qualityLevel(best.dpi, best.q),
			dpi: best.dpi, q: best.q,
			note: "images",
			info: `gambar ${best.dpi} dpi, kualitas JPEG ${best.q}`,
		});
	} finally {
		base.destroy();
	}
}
