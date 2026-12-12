/* ==================================================
   Application Configuration（唯一的設定來源）
   admin/admin.js 與 supabase-test.html 也從這裡讀取
================================================== */

// Supabase Configuration
export const SUPABASE_URL = "https://rcyqxzerhpdneagmjwjf.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_UykY-RJm0HyKtmJkkE9CWg_CDFpwlHJ";
export const SUPABASE_IMAGE_BUCKET = "restaurant-images";

// Storage Keys
export const STORAGE_KEYS = {
    RESTAURANTS: "restaurants",
    RESTAURANT_GROUPS: "restaurantGroups",
    CURRENT_GROUP: "currentGroupId",
    DISPLAY_SETTINGS: "displaySettings",
    FAVORITES: "favorites",
    SYNC_QUEUE: "syncQueue",
    THEME: "theme",
    LAST_VIEWED_ANNOUNCEMENTS: "lastViewedAnnouncements",
    ANNOUNCEMENTS_CACHE: "announcementsCache"
};

// Group Configuration
export const UNCATEGORIZED_GROUP_NAME = "未分類";
// 未登入 / 尚未取得雲端群組時使用的前端虛擬「未分類」群組
export const VIRTUAL_UNCATEGORIZED_ID = "uncategorized-default";

// 前端路由（單層路徑，例如 /login）
export const AUTH_ROUTES = ["login", "register", "forgot-password", "resend-verification", "reset-password"];

// App 所在的基礎路徑：支援部署在網域根目錄或子路徑（例如 GitHub Pages 的 /my-restaurant/）
export const APP_BASE = (() => {
    const parts = window.location.pathname.split("/");
    const last = parts[parts.length - 1];
    if (AUTH_ROUTES.includes(last) || last === "index.html") {
        parts[parts.length - 1] = "";
    }
    const base = parts.join("/");
    return base.endsWith("/") ? base : `${base}/`;
})();

// Week Days Configuration
export const WEEK_DAYS = [
    { key: "monday", label: "一" },
    { key: "tuesday", label: "二" },
    { key: "wednesday", label: "三" },
    { key: "thursday", label: "四" },
    { key: "friday", label: "五" },
    { key: "saturday", label: "六" },
    { key: "sunday", label: "日" }
];

// 營業時間快速選取日期
export const HOURS_DAY_PRESETS = [
    { label: "每天", days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] },
    { label: "平日", days: ["monday", "tuesday", "wednesday", "thursday", "friday"] },
    { label: "週末", days: ["saturday", "sunday"] }
];

// 營業時間快速套用時段
export const HOURS_TIME_PRESETS = [
    { label: "早餐 06:00–11:00", start: "06:00", end: "11:00" },
    { label: "午晚 11:00–21:00", start: "11:00", end: "21:00" },
    { label: "全天 10:00–22:00", start: "10:00", end: "22:00" },
    { label: "宵夜 18:00–02:00", start: "18:00", end: "02:00" }
];

// Display Settings Defaults
export const DISPLAY_SETTINGS_DEFAULTS = {
    fontSize: "medium",
    viewMode: "card",
    customOrder: {},
    visibleCategories: ["早餐", "午餐", "晚餐", "飲料", "點心", "速食"]
};

// All Categories Configuration
export const ALL_CATEGORIES = [
    { name: "早餐", icon: "🍳" },
    { name: "午餐", icon: "🍱" },
    { name: "晚餐", icon: "🍽️" },
    { name: "飲料", icon: "🧋" },
    { name: "點心", icon: "🍰" },
    { name: "速食", icon: "🍔" },
    { name: "日式料理", icon: "🍣" },
    { name: "美式/西式", icon: "🥩" },
    { name: "中式/台菜", icon: "🥟" },
    { name: "韓式料理", icon: "🥘" },
    { name: "義式/披薩", icon: "🍕" },
    { name: "泰式/南洋", icon: "🍜" },
    { name: "港式/茶餐廳", icon: "🇭🇰" },
    { name: "火鍋/燒烤", icon: "🍲" },
    { name: "咖啡廳/下午茶", icon: "☕" },
    { name: "居酒屋/餐酒館", icon: "🍻" },
    { name: "吃到飽/自助餐", icon: "🦀" },
    { name: "宵夜場", icon: "🌙" },
    { name: "素食/蔬食", icon: "🥗" },
    { name: "親子餐廳", icon: "🧸" },
    { name: "烘焙/麵包", icon: "🍞" },
    { name: "冰品/甜湯", icon: "🍧" },
    { name: "小吃/夜市", icon: "🍢" },
    { name: "健康餐盒/沙拉", icon: "🥗" },
    { name: "其他", icon: "🏷️" }
];

// Image Processing Configuration
export const IMAGE_CONFIG = {
    MAX_SIZE: 1600,
    QUALITY: 0.82
};

// Font Size Options
export const FONT_SIZE_OPTIONS = ["extra-small", "small", "medium", "large", "extra-large"];

// Theme Options
export const THEME_OPTIONS = ["light", "dark", "system"];
