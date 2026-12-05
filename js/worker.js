// Vijjavana Compress PDF — Web Worker: memuat MuPDF (WebAssembly) lalu mengompres PDF di latar belakang.
// Semua proses terjadi di perangkat pengguna; tidak ada data yang dikirim ke mana pun.
//
// Developed by Herman, M.Pd. | 2026 — Lisensi: AGPL-3.0-or-later.

import { compressPdf, CompressError } from "./engine.js";

let mupdf = null;

const ready = import("../vendor/mupdf-1.28.6/mupdf.js").then(
	(m) => {
		mupdf = m;
		try { mupdf.setLog({ error() {}, warning() {} }); } catch (e) { /* log bawaan dibiarkan */ }
		postMessage({ type: "ready" });
	},
	(e) => postMessage({ type: "fatal", message: String(e && e.message || e) }),
);

function errorCode(e) {
	if (e instanceof CompressError) return e.code;
	const msg = String(e && e.message || e).toLowerCase();
	if (e instanceof RangeError || msg.includes("memory") || msg.includes("alloc")) return "memory";
	return "failed";
}

self.onmessage = async (ev) => {
	await ready;
	const { type, id, buffer, targetKB, stripMeta } = ev.data;
	if (type !== "compress" || !mupdf) return;
	try {
		const input = new Uint8Array(buffer);
		const r = await compressPdf(mupdf, input, targetKB, (p) => postMessage({ type: "progress", id, ...p }), { stripMeta });
		// Pastikan hasil punya ArrayBuffer sendiri agar bisa dipindahkan (transfer) tanpa disalin lagi.
		const out = r.bytes.byteOffset === 0 && r.bytes.byteLength === r.bytes.buffer.byteLength ? r.bytes : r.bytes.slice();
		postMessage(
			{ type: "done", id, bytes: out, ok: r.ok, level: r.level, info: r.info, note: r.note, dpi: r.dpi, q: r.q, meta: r.meta },
			[out.buffer],
		);
	} catch (e) {
		postMessage({ type: "error", id, code: errorCode(e), message: String(e && e.message || e) });
	}
};
