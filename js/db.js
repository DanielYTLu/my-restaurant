/* ==================================================
   IndexedDB 簡易 key-value 儲存
   餐廳資料（可能含離線圖片）與同步佇列放這裡，
   避免塞爆 localStorage 約 5MB 的上限。
   瀏覽器不支援 IndexedDB 時自動退回記憶體儲存。
================================================== */

const DB_NAME = "shiguang";
const DB_VERSION = 1;
const STORE = "kv";

let dbPromise = null;
const memoryFallback = new Map();

function openDatabase() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
        if (typeof indexedDB === "undefined") {
            resolve(null);
            return;
        }

        try {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(STORE)) {
                    request.result.createObjectStore(STORE);
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => {
                console.warn("⚠️ IndexedDB 無法開啟，改用記憶體暫存：", request.error);
                resolve(null);
            };
            request.onblocked = () => resolve(null);
        } catch (error) {
            console.warn("⚠️ IndexedDB 無法使用：", error);
            resolve(null);
        }
    });

    return dbPromise;
}

function runTransaction(mode, action) {
    return openDatabase().then(db => {
        if (!db) return null;
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(STORE, mode);
            const request = action(transaction.objectStore(STORE));
            transaction.oncomplete = () => resolve(request?.result);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    });
}

export async function idbGet(key) {
    const db = await openDatabase();
    if (!db) return memoryFallback.get(key);
    return runTransaction("readonly", store => store.get(key));
}

export async function idbSet(key, value) {
    const db = await openDatabase();
    if (!db) {
        memoryFallback.set(key, value);
        return;
    }
    await runTransaction("readwrite", store => store.put(value, key));
}

export async function idbDelete(key) {
    const db = await openDatabase();
    if (!db) {
        memoryFallback.delete(key);
        return;
    }
    await runTransaction("readwrite", store => store.delete(key));
}
