# TVAPP — Android TV 追劇清單鎖定網站與混合播放器

這是一個零依賴（免 `npm install`）的 Node.js 全端網站系統，專為解決 **Android TV 瀏覽器難點擊、網頁廣告多、每次都要重找播放線路（哪一個雲）** 的痛點而設計：

- **手機 / 電腦管理後台 (`/admin`)**：貼上 `gimyai.tw` 劇集網址（或直接瀏覽熱門分類），一鍵抓出所有「雲」線路與集數，指定並鎖定你要的「雲」，加入電視片單，還可開啟「清單鎖定」防止誤刪或更動。
- **Android TV 遙控器端 (`/tv`)**：專為電視方向鍵（D-pad）打造的大卡片介面，只顯示你鎖定的劇集；優先以乾淨的全螢幕 HLS.js 播放器直接串流播放（支援記憶續播、快轉、自動播下一集），遇到非 m3u8 線路則自動退回網頁模式。

---

## 本機快速啟動（區網給 Android TV 連）

需要 Node.js >= 18：

```bash
node server.js
```

啟動後終端機會顯示本機與區網網址，例如：
- **手機 / 電腦管理後台**：`http://localhost:3000/admin`
- **Android TV 端**：`http://<你的電腦區網IP>:3000/tv`

---

## 雲端部署（GitHub + Vercel 或 Google Cloud Run）

### 方案 A：GitHub + Vercel（免費且支援手機在外管理）

1. 將此專案推上你的 GitHub Repository。
2. 在 GitHub 建立一個 **Private Gist**（裡面放一個名為 `watchlist.json`、內容為 `{}` 的檔案），記下 **Gist ID**，並產生一個有 `gist` 權限的 **GitHub Personal Access Token**。
3. 在 Vercel 匯入該 GitHub 專案，設定環境變數：
   - `GITHUB_TOKEN`：你的 GitHub Token
   - `GIST_ID`：你的 Gist ID
4. 部署完成後，Vercel 就會自動把你的鎖定片單同步儲存在自己的 GitHub Gist 中。

### 方案 B：Google Cloud Run（使用內建 Dockerfile）

專案已內建 `Dockerfile`，可直接部署到 Google Cloud Run（同樣建議搭配 `GITHUB_TOKEN` 與 `GIST_ID` 環境變數做雲端持久化儲存）。

---

## Android TV 遙控器操作說明

| 畫面 | 按鍵 | 功能 |
| :--- | :--- | :--- |
| 片單 / 選集 | 方向鍵（上下左右） | 移動焦點卡片 |
| 片單 / 選集 | OK / Enter | 開啟劇集或立即播放 |
| 播放中 | 左 / 右鍵 | 倒退 / 快轉 15 秒 |
| 播放中 | OK / Enter | 暫停 / 繼續播放 |
| 播放中 | 上鍵 | 顯示操作列（上/下一集、切換雲、網頁模式） |
| 播放中 | 返回鍵 / Esc | 關閉操作列或返回選集 |

---

## 第二階段：Android TV 薄殼 APK 整合預留

`/tv` 播放器已預留原生橋接介面 `window.AndroidTVBridge.openWebFallback(url, title)`。當第一階段網站測試滿意後，可直接打包一個極簡的 Android TV WebView 薄殼 APK，開機或點擊圖示即全螢幕載入 `/tv`，並把網頁模式導向原生 WebView 處理。
