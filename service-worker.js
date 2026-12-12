// 改版時請更新版本號，舊快取會在啟用時清除
const CACHE_VERSION = "my-restaurants-v3";
const APP_SHELL = [
    "./",
    "./index.html",
    "./style.css",
    "./manifest.json",
    "./icons/icon-192.png",
    "./css/components.css",
    "./css/features.css",
    "./css/layout.css",
    "./css/reset.css",
    "./css/sections.css",
    "./css/tutorial.css",
    "./css/typography.css",
    "./css/utilities.css",
    "./js/announcements.js",
    "./js/app.js",
    "./js/auth.js",
    "./js/config.js",
    "./js/db.js",
    "./js/dialog.js",
    "./js/group.js",
    "./js/groupUI.js",
    "./js/image.js",
    "./js/loading.js",
    "./js/menu.js",
    "./js/randomPicker.js",
    "./js/restaurant.js",
    "./js/restaurantDetail.js",
    "./js/restaurantForm.js",
    "./js/search.js",
    "./js/storage.js",
    "./js/supabase.js",
    "./js/theme.js",
    "./js/tutorial.js",
    "./js/ui.js",
    "./js/utils.js",
    "./js/view.js"
];

const isFileProtocol = self.location.protocol === "file:";

self.addEventListener("install", event => {
    if (isFileProtocol) {
        return;
    }
    event.waitUntil(
        caches.open(CACHE_VERSION).then(cache => cache.addAll(APP_SHELL))
    );
    self.skipWaiting();
});

self.addEventListener("activate", event => {
    if (isFileProtocol) {
        return;
    }
    event.waitUntil(
        caches.keys().then(keys => Promise.all(
            keys
                .filter(key => key !== CACHE_VERSION)
                .map(key => caches.delete(key))
        ))
    );
    self.clients.claim();
});

self.addEventListener("fetch", event => {
    if (event.request.method !== "GET") {
        return;
    }

    if (isFileProtocol || event.request.url.startsWith("file:")) {
        event.respondWith(fetch(event.request));
        return;
    }

    // 只快取同網域的靜態檔案；Supabase API 等跨網域請求一律走網路，避免讀到過期或他人資料
    const requestUrl = new URL(event.request.url);
    if (requestUrl.origin !== self.location.origin || requestUrl.pathname.startsWith("/api/")) {
        return;
    }

    event.respondWith(
        fetch(event.request)
            .then(response => {
                if (response.ok) {
                    const copy = response.clone();
                    caches.open(CACHE_VERSION).then(cache => cache.put(event.request, copy));
                }
                return response;
            })
            .catch(async () => {
                const cached = await caches.match(event.request);
                if (cached) return cached;
                // 離線時的 SPA 路由（/login 等）退回首頁
                if (event.request.mode === "navigate") return caches.match("./index.html");
                return Response.error();
            })
    );
});

