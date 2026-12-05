// Vijjavana Compress PDF — antarmuka: pilih target, antrean file, hasil, unduh/bagikan.
// Semua file hanya ada di memori tab ini; tidak ada yang disimpan atau diunggah.
//
// Developed by Herman, M.Pd. | 2026 — Lisensi: AGPL-3.0-or-later.

import { makeZip } from "./zip.js";

const PRESETS = [100, 150, 300, 600, 1200, 2400, 4800, 9600, 19200];
const DEFAULT_KB = 150;
const MIN_KB = 10;
const MAX_KB = 1_000_000;
const STORE_KEY = "vijjavana-target-kb";        // hanya angka target, bukan file
const IS_MOBILE = navigator.userAgentData?.mobile
	?? (matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820);
const MAX_MB = IS_MOBILE ? 100 : 200;
const RESTART_AFTER_BYTES = 25e6;           // mulai ulang mesin setelah file besar agar memori lega
const SLOW_HINT_MS = 8000;

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 });

/** Ukuran file: 1 KB = 1000 byte (aman terhadap batas situs mana pun). */
function fmtBytes(b) {
	if (b >= 1e6) return nf.format(Math.round(b / 1e4) / 100) + " MB";
	return Math.max(1, Math.round(b / 1e3)).toLocaleString("id-ID") + " KB";
}
function fmtKB(kb) {
	return kb >= 1000 ? nf.format(kb / 1000) + " MB" : nf.format(kb) + " KB";
}

/** Buat elemen: h("p", { class: "x" }, "teks", anak, …). Teks selalu lewat textContent. */
function h(tag, props = {}, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === "class") el.className = v;
		else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
		else el.setAttribute(k, v === true ? "" : v);
	}
	for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
	return el;
}

const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function iconButton(label, onclick) {
	const b = h("button", { type: "button", class: "icon-btn", "aria-label": label, title: label, onclick });
	b.innerHTML = ICON_X; // ikon statis, bukan data pengguna
	return b;
}

// ------------------------------------------------------------------ target

const targetLabel = $("targetLabel");
const customBox = $("custom"), customSize = $("customSize"), customUnit = $("customUnit"), customErr = $("customErr");
const customRadio = $("presetCustom");      // tombol ke-10 "Lainnya": membuka isian ukuran sendiri
const radios = [...document.querySelectorAll('input[name="preset"]')].filter((r) => r !== customRadio);
let targetKB = DEFAULT_KB;

/** Isi kotak "Ukuran lain" dengan nilai kb (MB bila bulat per 100 KB). */
function fillCustom(kb) {
	if (kb >= 1000 && kb % 100 === 0) { customUnit.value = "1000"; customSize.value = nf.format(kb / 1000); }
	else { customUnit.value = "1"; customSize.value = nf.format(kb); }
}

function loadTarget() {
	try {
		const v = Number(localStorage.getItem(STORE_KEY));
		if (v >= MIN_KB && v <= MAX_KB) return v;
	} catch (e) { /* penyimpanan diblokir: pakai bawaan */ }
	return DEFAULT_KB;
}

function setTarget(kb, source) {
	targetKB = kb;
	try { localStorage.setItem(STORE_KEY, String(kb)); } catch (e) { /* abaikan */ }
	if (source === "custom") {
		customRadio.checked = true;
	} else {
		for (const r of radios) r.checked = Number(r.value) === kb;
		customBox.hidden = true;
		customSize.value = "";
		customErr.textContent = "";
		customSize.removeAttribute("aria-invalid");
	}
	targetLabel.textContent = fmtKB(kb);
}

function readCustom() {
	const raw = customSize.value.trim().replace(/\s/g, "").replace(",", ".");
	if (!raw) return null;
	const kb = Number(raw) * Number(customUnit.value);
	return Number.isFinite(kb) ? Math.round(kb * 100) / 100 : NaN;
}

function onCustomInput() {
	const kb = readCustom();
	if (kb === null) {
		customErr.textContent = "";
		customSize.removeAttribute("aria-invalid");
		return;
	}
	if (!(kb >= MIN_KB && kb <= MAX_KB)) {
		customErr.textContent = `Isi angka antara ${MIN_KB} KB dan ${fmtKB(MAX_KB)}.`;
		customSize.setAttribute("aria-invalid", "true");
		return;
	}
	customErr.textContent = "";
	customSize.removeAttribute("aria-invalid");
	setTarget(kb, "custom");
}

radios.forEach((r) => r.addEventListener("change", () => r.checked && setTarget(Number(r.value), "preset")));
// "Lainnya": tampilkan isian berisi target saat ini (target tidak berubah sampai angka baru diisi).
function openCustom() {
	if (!customBox.hidden) return;
	customBox.hidden = false;
	fillCustom(targetKB);
}
customRadio.addEventListener("change", () => customRadio.checked && openCustom());
// Ketuk/klik (bukan panah keyboard): langsung siap mengetik.
customRadio.addEventListener("click", (e) => {
	if (e.detail === 0) return;
	openCustom();
	customSize.focus();
	customSize.select();
});
customSize.addEventListener("input", onCustomInput);
customUnit.addEventListener("change", onCustomInput);

{
	const kb = loadTarget();
	if (PRESETS.includes(kb)) {
		setTarget(kb, "init");
	} else {
		setTarget(kb, "custom");
		customBox.hidden = false;
		fillCustom(kb);
	}
}

// ------------------------------------------------------------------ opsi hapus metadata

const META_KEY = "vijjavana-strip-meta";        // hanya "1"/"0", bukan file
const stripMetaBox = $("stripMeta");
try { stripMetaBox.checked = localStorage.getItem(META_KEY) === "1"; } catch (e) { /* bawaan: tidak dicentang */ }
stripMetaBox.addEventListener("change", () => {
	try { localStorage.setItem(META_KEY, stripMetaBox.checked ? "1" : "0"); } catch (e) { /* abaikan */ }
});

/** Target saran berikutnya: preset terkecil yang cukup longgar untuk hasil ini. */
function nextTarget(resultBytes, currentKB) {
	const need = Math.max(currentKB + 1, (resultBytes / 1000) * 1.15);
	const p = PRESETS.find((x) => x >= need);
	if (p) return p;
	return need >= 1000 ? Math.ceil(need / 500) * 500 : Math.ceil(need / 50) * 50;
}

// ------------------------------------------------------------------ mesin (Web Worker)

const engineBox = $("engine"), engineText = $("engineText");
let worker = null;
let workerReady = false;
let engineDead = false;
let firstStart = true;

function browserSupported() {
	return typeof WebAssembly === "object" && typeof Worker === "function"
		&& typeof CompressionStream === "function" && typeof Blob.prototype.arrayBuffer === "function";
}

function engineFailure(unsupported) {
	engineDead = true;
	engineBox.hidden = false;
	engineBox.classList.add("error");
	engineText.textContent = unsupported
		? "Browser ini belum didukung. Perbarui Chrome, Edge, Firefox, atau Safari."
		: "Mesin kompres gagal dimuat. Periksa koneksi internet, lalu muat ulang halaman.";
	for (const it of queue.splice(0)) setError(it, "engine");
	if (current) { setError(current, "engine"); current = null; }
}

function startWorker() {
	workerReady = false;
	try {
		worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
	} catch (e) {
		engineFailure(true);
		return;
	}
	worker.onmessage = onWorkerMessage;
	worker.onerror = (e) => {
		e.preventDefault();
		if (!workerReady) { engineFailure(false); return; }
		// Worker mati di tengah proses (biasanya kehabisan memori).
		if (current) { const it = current; current = null; setError(it, "memory"); }
		restartWorker();
	};
}

function restartWorker() {
	if (worker) worker.terminate();
	worker = null;
	if (!engineDead) startWorker();
}

function onWorkerMessage({ data: m }) {
	if (m.type === "ready") {
		workerReady = true;
		if (firstStart) { firstStart = false; engineBox.hidden = true; registerOffline(); }
		pump();
	} else if (m.type === "fatal") {
		engineFailure(false);
	} else if (m.type === "progress") {
		if (current && current.id === m.id) { current.progress = m; updateProgress(current); }
	} else if (m.type === "done") {
		if (!current || current.id !== m.id) return;
		const it = current;
		current = null;
		it.state = "done";
		it.result = {
			ok: m.ok, level: m.level, info: m.info, note: m.note, dpi: m.dpi, q: m.q, meta: m.meta,
			size: m.bytes.byteLength, blob: new Blob([m.bytes], { type: "application/pdf" }),
		};
		it.url = URL.createObjectURL(it.result.blob);
		renderItem(it);
		announce(`${it.file.name}: selesai, ${fmtBytes(it.result.size)}, ${it.result.ok ? "di bawah target" : "masih di atas target"}.`);
		if (it.file.size > RESTART_AFTER_BYTES) restartWorker();
		afterChange();
		pump();
	} else if (m.type === "error") {
		if (!current || current.id !== m.id) return;
		const it = current;
		current = null;
		setError(it, m.code);
		if (m.code === "memory" || m.code === "failed") restartWorker();
		pump();
	}
}

// ------------------------------------------------------------------ antrean

const items = new Map();
const queue = [];
let current = null;
let seq = 0;

async function pump() {
	if (current || !workerReady || engineDead) return;
	const it = queue.shift();
	if (!it) return;
	current = it;
	it.state = "processing";
	it.progress = { phase: "read", pct: 1 };
	it.started = performance.now();
	it.slowShown = false;
	renderItem(it);
	let buffer;
	try {
		buffer = await it.file.arrayBuffer();
	} catch (e) {
		if (current === it) { current = null; setError(it, "read"); pump(); }
		return;
	}
	if (current !== it) return; // dibatalkan saat membaca
	worker.postMessage({ type: "compress", id: it.id, buffer, targetKB: it.targetKB, stripMeta: it.stripMeta }, [buffer]);
}

function addFiles(fileList) {
	const files = [...fileList];
	if (!files.length) return;
	const frag = document.createDocumentFragment();
	for (const file of files) {
		const it = { id: ++seq, file, targetKB, stripMeta: stripMetaBox.checked, state: "queued", downloaded: false };
		it.li = h("li", { class: "item" });
		items.set(it.id, it);
		frag.append(it.li);
		const looksPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
		if (!looksPdf) setError(it, "not_pdf", false);
		else if (file.size > MAX_MB * 1e6) setError(it, "too_big", false);
		else if (engineDead) setError(it, "engine", false);
		else { queue.push(it); renderItem(it); }
	}
	list.prepend(frag);
	afterChange();
	pump();
}

function setError(it, code, announceIt = true) {
	it.state = "error";
	it.error = code;
	renderItem(it);
	if (announceIt) announce(`${it.file.name}: ${errorText(code)}`);
	afterChange();
}

function retry(it, kb) {
	if (it.url) URL.revokeObjectURL(it.url);
	Object.assign(it, { targetKB: kb, state: "queued", result: null, url: null, error: null, downloaded: false });
	queue.push(it);
	renderItem(it);
	afterChange();
	pump();
}

function removeItem(it) {
	const qi = queue.indexOf(it);
	if (qi >= 0) queue.splice(qi, 1);
	if (current === it) { current = null; restartWorker(); }
	if (it.url) URL.revokeObjectURL(it.url);
	it.li.remove();
	items.delete(it.id);
	afterChange();
	pump();
}

// ------------------------------------------------------------------ tampilan item

const list = $("list"), results = $("results"), countEl = $("count");
const zipAll = $("zipAll"), clearAll = $("clearAll");

const PHASE_TEXT = {
	read: "Membaca PDF…",
	analyze: "Memeriksa gambar…",
	search: "Mencari pengaturan terbaik…",
	apply: "Mengompres gambar…",
	save: "Menyimpan…",
};

function errorText(code) {
	switch (code) {
		case "encrypted": return "File ini dikunci kata sandi. Buka kuncinya dulu, lalu coba lagi.";
		case "invalid": return "File ini rusak atau bukan PDF. Coba simpan ulang PDF-nya, lalu pilih lagi.";
		case "not_pdf": return "Bukan file PDF. Pilih file berakhiran .pdf.";
		case "too_big": return `File terlalu besar untuk diproses di perangkat ini (maks. ${MAX_MB} MB).${IS_MOBILE ? " Coba di laptop." : ""}`;
		case "memory": return "Memori perangkat tidak cukup untuk file ini. Tutup aplikasi lain atau coba di laptop.";
		case "read": return "File tidak bisa dibaca. Pilih ulang filenya.";
		case "engine": return "Mesin kompres belum siap. Muat ulang halaman, lalu coba lagi.";
		default: return "Terjadi kesalahan saat mengompres file ini. Coba lagi, atau pilih target lain.";
	}
}

function outName(name) {
	return name.replace(/\.pdf$/i, "") + "_compressed.pdf";
}

function renderItem(it) {
	const li = it.li;
	li.className = "item" + (it.state === "queued" || it.state === "processing" ? " is-active" : it.state === "error" ? " is-error" : "");
	const name = h("p", { class: "name" }, it.file.name);
	const main = h("div", { class: "item-main" }, name);
	const actions = h("div", { class: "item-actions" });

	if (it.state === "queued") {
		main.append(h("p", { class: "meta" }, `Menunggu giliran · target ${fmtKB(it.targetKB)}`));
		actions.append(iconButton(`Batalkan ${it.file.name}`, () => removeItem(it)));
	} else if (it.state === "processing") {
		const meta = h("p", { class: "meta" });
		const bar = h("progress", { class: "progress", max: "100", value: "1", "aria-label": `Kemajuan ${it.file.name}` });
		const slow = h("p", { class: "meta", hidden: true }, "Gambar besar bisa butuh 30 detik atau lebih di HP.");
		it.ui = { meta, bar, slow };
		main.append(meta, bar, slow);
		actions.append(iconButton(`Batalkan ${it.file.name}`, () => removeItem(it)));
		li.replaceChildren(main, actions);
		updateProgress(it);
		return;
	} else if (it.state === "error") {
		main.append(h("p", { class: "meta" }, h("span", { class: "err" }, errorText(it.error))));
		actions.append(iconButton(`Hapus ${it.file.name} dari daftar`, () => removeItem(it)));
	} else if (it.state === "done") {
		renderDone(it, main, actions);
	}
	it.ui = null;
	li.replaceChildren(main, actions);
}

/** Perbarui teks & bar kemajuan tanpa membangun ulang item (fokus tombol Batal tetap). */
function updateProgress(it) {
	if (!it.ui) return;
	const p = it.progress || {};
	let text = PHASE_TEXT[p.phase] || "Mengompres…";
	if (p.phase === "apply" && p.total > 1) text = `Mengompres gambar ${p.done + 1} dari ${p.total}…`;
	it.ui.meta.textContent = `${text} · target ${fmtKB(it.targetKB)}`;
	it.ui.bar.value = Math.max(1, Math.round(p.pct || 1));
	it.ui.slow.hidden = performance.now() - it.started <= SLOW_HINT_MS;
}

function renderDone(it, main, actions) {
	const r = it.result;
	const target = fmtKB(it.targetKB);
	const badge = r.ok
		? h("span", { class: "badge ok" }, `Di bawah ${target}`)
		: h("span", { class: "badge warn" }, `Di atas ${target}`);
	main.append(h("p", { class: "meta" }, `${fmtBytes(it.file.size)} → `, h("strong", {}, fmtBytes(r.size)), " ", badge));

	const metaNote = r.meta ? " Metadata dihapus." : "";
	if (r.note === "unchanged") {
		main.append(h("p", { class: "meta" }, "Sudah di bawah target. File tidak diubah."));
	} else if (r.note === "meta_only") {
		main.append(h("p", { class: "meta" }, "Sudah di bawah target. Hanya metadata yang dihapus."));
	} else if (r.note === "structure") {
		main.append(h("p", { class: "meta" }, "Gambar tidak diubah; struktur PDF dirapikan." + metaNote));
	} else if (r.note === "images") {
		main.append(h("p", { class: "meta" }, `Kualitas gambar: ${r.level} `, h("span", { class: "detail" }, `(${r.dpi} dpi, JPEG ${r.q})`), metaNote));
	} else if (r.meta) {
		main.append(h("p", { class: "meta" }, metaNote.trim()));
	}

	if (!r.ok) {
		const msg = r.note === "no_images"
			? "PDF ini hampir tanpa gambar, jadi tidak bisa dikecilkan lebih jauh."
			: `Belum bisa di bawah ${target}. Hasil terkecil ${fmtBytes(r.size)}.`;
		const advice = h("div", { class: "advice" }, h("span", {}, msg));
		const next = nextTarget(r.size, it.targetKB);
		if (next <= MAX_KB) advice.append(h("button", { type: "button", class: "btn ghost", onclick: () => retry(it, next) }, `Kompres ulang ke ${fmtKB(next)}`));
		main.append(advice);
	} else if (r.level === "Rendah") {
		const next = nextTarget(Math.max(r.size, it.targetKB * 1000), it.targetKB);
		main.append(h("div", { class: "advice" },
			h("span", {}, "Gambar jadi kurang tajam. Kalau situs tujuan mengizinkan, pilih target lebih besar."),
			h("button", { type: "button", class: "btn ghost", onclick: () => retry(it, next) }, `Kompres ulang ke ${fmtKB(next)}`)));
	}

	const filename = outName(it.file.name);
	actions.append(h("a", {
		class: "btn", href: it.url, download: filename,
		"aria-label": `Unduh ${filename}`, onclick: () => { it.downloaded = true; },
	}, "Unduh"));
	if (canShareFiles) {
		actions.append(h("button", {
			type: "button", class: "btn ghost", "aria-label": `Bagikan ${filename}`,
			onclick: () => shareItem(it, filename),
		}, "Bagikan"));
	}
}

const canShareFiles = (() => {
	try {
		return IS_MOBILE && typeof navigator.canShare === "function"
			&& navigator.canShare({ files: [new File(["x"], "x.pdf", { type: "application/pdf" })] });
	} catch (e) {
		return false;
	}
})();

async function shareItem(it, filename) {
	try {
		await navigator.share({ files: [new File([it.result.blob], filename, { type: "application/pdf" })], title: filename });
		it.downloaded = true;
	} catch (e) {
		if (e.name !== "AbortError") announce("Gagal membagikan file. Coba tombol Unduh.");
	}
}

function afterChange() {
	const all = [...items.values()];
	const done = all.filter((it) => it.state === "done");
	results.classList.toggle("is-empty", all.length === 0);
	countEl.textContent = all.length ? `(${all.length})` : "";
	zipAll.hidden = done.length < 2;
	clearAll.hidden = all.length === 0;
}

const announcer = $("announce");
function announce(text) {
	announcer.textContent = "";
	setTimeout(() => { announcer.textContent = text; }, 50);
}

// Tampilkan petunjuk "butuh waktu" untuk item yang sedang diproses lama.
setInterval(() => {
	if (current && current.state === "processing" && performance.now() - current.started > SLOW_HINT_MS && !current.slowShown) {
		current.slowShown = true;
		updateProgress(current);
	}
}, 1000);

// ------------------------------------------------------------------ unduh semua / hapus semua

zipAll.addEventListener("click", async () => {
	const done = [...items.values()].filter((it) => it.state === "done");
	zipAll.disabled = true;
	const label = zipAll.textContent;
	zipAll.textContent = "Menyiapkan ZIP…";
	try {
		const blob = await makeZip(done.map((it) => ({ name: outName(it.file.name), blob: it.result.blob })));
		const url = URL.createObjectURL(blob);
		const a = h("a", { href: url, download: "Vijjavana-hasil-kompres.zip" });
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
		done.forEach((it) => { it.downloaded = true; });
	} finally {
		zipAll.disabled = false;
		zipAll.textContent = label;
	}
});

const confirmDlg = $("confirm");
clearAll.addEventListener("click", () => {
	const all = [...items.values()];
	const pending = all.filter((it) => (it.state === "done" && !it.downloaded) || it.state === "queued" || it.state === "processing");
	if (!pending.length) { clearEverything(); return; }
	const busy = all.some((it) => it.state === "queued" || it.state === "processing");
	const unsaved = all.some((it) => it.state === "done" && !it.downloaded);
	$("confirmTitle").textContent = `Hapus ${all.length} file dari daftar?`;
	$("confirmText").textContent = [
		unsaved && "Hasil yang belum diunduh akan hilang.",
		busy && "File yang sedang menunggu atau diproses akan dibatalkan.",
	].filter(Boolean).join(" ");
	confirmDlg.returnValue = "";
	if (typeof confirmDlg.showModal === "function") confirmDlg.showModal();
	else if (window.confirm($("confirmTitle").textContent)) clearEverything();
});
confirmDlg.addEventListener("close", () => {
	if (confirmDlg.returnValue === "ok") clearEverything();
});

function clearEverything() {
	queue.length = 0;
	if (current) { current = null; restartWorker(); }
	for (const it of items.values()) if (it.url) URL.revokeObjectURL(it.url);
	items.clear();
	list.replaceChildren();
	afterChange();
	announce("Daftar dikosongkan.");
}

// ------------------------------------------------------------------ pilih / seret file

const drop = $("drop"), picker = $("file");
$("hint").replaceChildren("Bisa beberapa file sekaligus · ", h("span", { class: "nowrap" }, `maks. ${MAX_MB} MB per file`));
$("pick").addEventListener("click", () => picker.click());
picker.addEventListener("change", () => {
	addFiles(picker.files);
	picker.value = "";
});

// Seluruh halaman menerima file yang diseret, agar PDF tidak terbuka di tab dan hasil hilang.
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
	if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
	e.preventDefault();
	dragDepth++;
	drop.classList.add("over");
});
window.addEventListener("dragover", (e) => {
	if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
	e.preventDefault();
	e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", () => {
	dragDepth = Math.max(0, dragDepth - 1);
	if (!dragDepth) drop.classList.remove("over");
});
window.addEventListener("drop", (e) => {
	if (!e.dataTransfer?.files?.length) return;
	e.preventDefault();
	dragDepth = 0;
	drop.classList.remove("over");
	addFiles(e.dataTransfer.files);
});

// Peringatkan bila tab ditutup padahal masih ada hasil yang belum diunduh / proses berjalan.
window.addEventListener("beforeunload", (e) => {
	const busy = current || queue.length || [...items.values()].some((it) => it.state === "done" && !it.downloaded);
	if (busy) {
		e.preventDefault();
		e.returnValue = "";
	}
});

// ------------------------------------------------------------------ bisa tanpa internet & pasang aplikasi

/** Simpan salinan aplikasi (bukan file pengguna) setelah mesin siap, agar tidak berebut unduhan. */
function registerOffline() {
	if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
	navigator.serviceWorker.register("./sw.js").catch(() => { /* tetap jalan online */ });
}

const installBtn = $("install"), iosDlg = $("iosInstall");
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvent = null;

// Chrome/Edge/Samsung Internet: tahan penawaran bawaan (mini-infobar) — pemasangan hanya lewat tombol.
window.addEventListener("beforeinstallprompt", (e) => {
	e.preventDefault();
	installEvent = e;
	installBtn.hidden = false;
});
window.addEventListener("appinstalled", () => {
	installEvent = null;
	installBtn.hidden = true;
	announce("Vijjavana sudah terpasang.");
});
// Safari iOS tidak punya penawaran pasang: tombol membuka petunjuk singkat.
if (isIOS && !isStandalone) installBtn.hidden = false;
// Safari tidak memfokus tombol saat diketuk: kembalikan fokus secara eksplisit saat petunjuk ditutup.
iosDlg.addEventListener("close", () => installBtn.focus());

installBtn.addEventListener("click", async () => {
	if (installEvent) {
		const e = installEvent;
		installEvent = null;
		installBtn.hidden = true; // penawaran hanya bisa dipakai sekali; tampil lagi bila browser menawarkan ulang
		try {
			await e.prompt();
			await e.userChoice;
		} catch (err) { /* dibatalkan */ }
		$("pick").focus(); // tombol Pasang sudah disembunyikan: fokus jangan hilang ke <body>
	} else if (isIOS && typeof iosDlg.showModal === "function") {
		iosDlg.showModal();
	}
});

// ------------------------------------------------------------------ mulai

if (browserSupported()) startWorker();
else engineFailure(true);
