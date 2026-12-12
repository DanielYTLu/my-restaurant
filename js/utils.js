/* ==================================================
   Utility Functions
================================================== */

// 除錯紀錄：預設關閉，在 Console 執行 localStorage.setItem("debug", "1") 後重新整理即可開啟
const DEBUG = (() => {
    try {
        return localStorage.getItem("debug") === "1";
    } catch {
        return false;
    }
})();

export function log(...args) {
    if (DEBUG) console.log(...args);
}

// UUID Generator
export function generateUuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Invite Code Generator（使用密碼學安全亂數，排除易混淆字元 0 O I 1）
export function generateInviteCode(length = 6) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const maxValid = 256 - (256 % chars.length); // 避免取餘數造成的偏差
    let code = "";
    while (code.length < length) {
        const [value] = crypto.getRandomValues(new Uint8Array(1));
        if (value < maxValid) code += chars[value % chars.length];
    }
    return code;
}

// Copy text to clipboard with fallback
export async function copyToClipboard(text) {
    if (!text) return false;

    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (err) {
            console.warn("navigator.clipboard.writeText 失敗，切換 fallback：", err);
        }
    }

    try {
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.style.position = "fixed";
        textArea.style.top = "-9999px";
        textArea.setAttribute("readonly", "");
        document.body.appendChild(textArea);
        textArea.select();
        const successful = document.execCommand("copy");
        textArea.remove();
        return successful;
    } catch (err) {
        console.error("Fallback 複製失敗：", err);
        return false;
    }
}

// HTML Escape Function
export function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

// Show Toast Notification（全 App 唯一的提示訊息函式）
export function showToast(message, type = "info", { duration } = {}) {
    document.querySelector(".toast")?.remove();

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    toast.setAttribute("role", type === "error" ? "alert" : "status");
    document.body.appendChild(toast);

    // 依文字長度決定顯示時間，長訊息不會一閃而過
    const visibleFor = duration ?? Math.min(5000, Math.max(1800, String(message).length * 70));

    window.setTimeout(() => {
        toast.classList.add("is-leaving");
        toast.addEventListener("animationend", () => toast.remove(), { once: true });
    }, visibleFor);
}

// Error Handler for Storage Operations
export function handleStorageError(error, context = "storage operation") {
    if (error?.name === "QuotaExceededError" || error?.name === "NS_ERROR_DOM_QUOTA_REACHED") {
        console.error(`❌ 本機儲存空間已滿，${context} 失敗：`, error);
        showToast("⚠️ 本機儲存空間已滿，部分離線資料可能無法儲存", "error");
    } else {
        console.error(`❌ ${context} 發生未預期錯誤：`, error);
    }
}

// 判斷是否為網路連線類錯誤（而不是權限或資料錯誤）
export function isNetworkError(error) {
    if (!error) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    const message = String(error.message || error.details || error).toLowerCase();
    return (
        message.includes("failed to fetch") ||
        message.includes("networkerror") ||
        message.includes("network request failed") ||
        message.includes("load failed") ||
        error.name === "TypeError" && message.includes("fetch")
    );
}

// Debounce function
export function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
    };
}
