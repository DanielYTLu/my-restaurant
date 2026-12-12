# 食光 (My Restaurant)

記錄自己常去的餐廳：照片、菜單、營業時間、地圖連結與備註，可以分群組管理，也能用邀請碼和朋友共享清單。
可安裝成 PWA，沒有網路時也能使用，恢復連線後會自動同步。

## 功能

- **餐廳清單**：分類、搜尋（含語音）、收藏、自訂排序、卡片 / 列表兩種檢視
- **營業時間**：每天分開設定，支援跨夜營業（例如 18:00～02:00），有「每天 / 平日 / 週末」與常用時段範本，也能把某天複製到整週
- **菜單圖片**：最多 3 張，可滑動切換、全螢幕縮放
- **群組**：私人 / 共享（邀請碼）/ 公開；共享群組的成員可以一起編輯，也可以自行退出
- **收藏是每個人自己的**：共享群組裡你收藏的餐廳不會影響其他成員
- **離線優先**：資料先存本機（IndexedDB），離線時的新增 / 修改 / 刪除 / 收藏會排入同步佇列，連線後自動上傳
- **隨機抽籤**：從目前畫面上的餐廳（會依分類、搜尋篩選）幫你決定要吃什麼
- **Google Maps 分享**：在手機上把 Google Maps 的地點「分享」給食光，會自動帶入店名、地址與電話
- 深色 / 淺色 / 跟隨系統主題、字體大小、新手教學、公告

## 技術架構

| 部分 | 使用技術 |
| --- | --- |
| 前端 | HTML + CSS + 原生 JavaScript（ES Modules），**不需要 npm 或建置工具** |
| 資料庫 / 登入 / 圖片 | [Supabase](https://supabase.com)（Postgres + Row Level Security、Auth、Storage bucket `restaurant-images`） |
| 地圖解析 API | Vercel Serverless Function：`api/parse-map.js` |
| 離線 | Service Worker + IndexedDB |

### 目錄結構

```text
├── index.html              主畫面（只載入 js/app.js，其他模組由 import 帶入）
├── 404.html / _redirects   靜態主機的登入路由支援（/login 等）
├── vercel.json             Vercel 的路由設定
├── service-worker.js       離線快取（改版時請更新 CACHE_VERSION）
├── style.css               匯入 css/ 內所有樣式
├── css/                    樣式（features.css 為新功能與深色模式）
├── js/
│   ├── app.js              啟動流程、模組之間的事件串接
│   ├── config.js           所有設定集中在這裡（Supabase、分類、營業時間範本…）
│   ├── restaurant.js       餐廳資料、收藏、離線同步佇列
│   ├── group.js            群組資料與權限判斷
│   ├── view.js             分類列 + 搜尋 → 目前畫面
│   ├── ui.js               餐廳卡片、顯示設定、排序
│   ├── restaurantForm.js   新增 / 編輯表單、營業時間編輯器、分享連結
│   ├── restaurantDetail.js 詳細資訊面板
│   ├── groupUI.js          群組介面（建立、加入、退出）
│   ├── dialog.js           App 內建對話框（取代 alert / confirm）
│   ├── storage.js / db.js  localStorage 與 IndexedDB
│   └── …                   auth、image、menu、search、theme、tutorial、announcements
├── admin/                  公告與使用者管理後台（需要 admin 角色）
├── api/parse-map.js        解析 Google Maps 分享連結（只允許 Google 網域）
└── supabase/migrations/    資料庫結構與 RLS 權限規則
```

## 本機執行

任何靜態伺服器都可以，例如：

```bash
python -m http.server 8080
```

然後開啟 <http://localhost:8080>。

> 直接雙擊開啟 `index.html`（`file://`）無法使用 ES Modules，請一定要透過伺服器。
> 本機伺服器在 `/login` 重新整理會 404，這是正常的；部署到 Vercel / Netlify 後會由路由設定處理。
> `/api/parse-map` 只有部署到 Vercel 時才會運作。

## 部署

- **Vercel**（建議）：直接匯入專案即可，`vercel.json` 與 `api/` 會自動生效。
- **Netlify / Cloudflare Pages**：使用 `_redirects`。
- **GitHub Pages**：使用 `404.html`；可部署在子路徑（例如 `/my-restaurant/`），程式會自動偵測。

## Supabase 設定

1. 在 `js/config.js` 設定 `SUPABASE_URL` 與 `SUPABASE_PUBLISHABLE_KEY`（publishable key 可以公開，權限由 RLS 控制）。
2. 依序執行 `supabase/migrations/` 內的 SQL。
3. 建立 public 的 Storage bucket：`restaurant-images`。
4. 建議在 Supabase Dashboard → Authentication 開啟 **Leaked password protection**。
5. 在 Authentication → URL Configuration 把網站網址加入 Redirect URLs（驗證信與重設密碼會導回這裡）。

### 權限重點

- 餐廳：自己的、自己所屬群組的、公開群組的才看得到；只有擁有者或共享群組成員可以修改。
- 加入共享群組只能透過資料庫函式 `join_shared_group`（每小時最多嘗試錯誤 10 次）。
- 使用者無法自行修改自己的 `role` / `status`。

## 除錯

在瀏覽器 Console 執行：

```js
localStorage.debug = "1"   // 開啟除錯訊息，重新整理後生效
localStorage.removeItem("debug")
```
