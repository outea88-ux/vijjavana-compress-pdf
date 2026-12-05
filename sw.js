// Vijjavana Compress PDF — service worker: menyimpan salinan FILE APLIKASI di perangkat agar tetap bisa
// dipakai tanpa internet. File PDF pengguna tidak pernah lewat sini (hasil berupa blob: lokal).
// Tidak ada pop-up: pemasangan hanya lewat tombol "Pasang aplikasi" di halaman.
//
// Developed by Herman, M.Pd. | 2026 — Lisensi: AGPL-3.0-or-later.

// VERSION diisi ulang otomatis oleh dev/build_release.py (sidik jari isi file di bawah).
// Versi baru dipakai setelah semua tab/jendela Vijjavana ditutup, jadi satu sesi tidak pernah
// mencampur file versi lama dan baru.
const VERSION = "22b474df3e2b";
const CACHE = "vijjavana-" + VERSION;
const FILES = [
	"./",
	"manifest.webmanifest",
	"css/style.css",
	"js/app.js",
	"js/worker.js",
	"js/engine.js",
	"js/zip.js",
	"vendor/mupdf-1.28.6/mupdf.js",
	"vendor/mupdf-1.28.6/mupdf-wasm.js",
	"vendor/mupdf-1.28.6/mupdf-wasm.wasm",
	"assets/favicon-64.png",
	"assets/icon-192.png",
	"assets/icon-512.png",
	"assets/icon-maskable-512.png",
	"assets/apple-touch-icon.png",
	"LICENSE.txt",
];

self.addEventListener("install", (e) => {
	e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) =>
		// vendor/ berversi di nama foldernya: boleh dari cache HTTP (tidak mengunduh 10 MB dua kali)
		new Request(f, { cache: f.startsWith("vendor/") ? "default" : "no-cache" })))));
});

self.addEventListener("activate", (e) => {
	e.waitUntil((async () => {
		for (const key of await caches.keys()) if (key.startsWith("vijjavana-") && key !== CACHE) await caches.delete(key);
		await self.clients.claim();
	})());
});

self.addEventListener("fetch", (e) => {
	const req = e.request;
	if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
	e.respondWith((async () => {
		const cache = await caches.open(CACHE);
		const hit = await cache.match(req, { ignoreSearch: true });
		if (hit) return hit;
		try {
			return await fetch(req); // mis. kode-sumber.zip: tidak disimpan, ambil dari jaringan
		} catch (err) {
			// Tanpa internet: alamat halaman lain (mis. index.html) tetap membuka aplikasi.
			const page = req.mode === "navigate" ? await cache.match("./") : undefined;
			if (page) return page;
			throw err;
		}
	})());
});
