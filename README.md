# TVAPP — Android TV 追劇清單鎖定網站與混合播放器

這是一個零依賴（免 `npm install`）的 Node.js 全端網站系統，專為解決 **Android TV 瀏覽器難點擊、網頁廣告多、每次都要重找播放線路（哪一個雲）** 的痛點而設計。

> 完整操作與維護說明請直接參閱中文記事本文件：[使用手冊.txt](使用手冊.txt)

---

## 線上正式網址（免開電腦）

- **總入口**：https://tvapp-sage.vercel.app/
- **手機 / 電腦管理後台**：https://tvapp-sage.vercel.app/admin
- **小米電視 / Android TV 觀看端**：https://tvapp-sage.vercel.app/tv

---

## 核心架構

- **Vercel Serverless（香港節點 `hkg1`）**：`vercel.json` 指定香港節點，讓手機直接透過雲端解析 `gimyai.tw` 劇集與各「雲」線路。
- **GitHub Secret Gist 永久同步**：透過環境變數 `GIST_ID` 與 `GITHUB_TOKEN` 將鎖定片單、指定雲線路與觀看進度儲存於私人 Gist (`watchlist.json`)。
- **Android TV 10-foot 遙控器端 (`/tv`)**：高對比方向鍵（D-pad）焦點導覽、HLS.js 全螢幕無廣告播放（3 秒無操作自動隱藏控制列）、自動記憶續播秒數、播完自動倒數接續下一集，並支援網頁模式備援與預留第二階段薄殼 APK 橋接 (`window.AndroidTVBridge`)。

---

## 本機備用啟動（區網模式）

需要 Node.js >= 18：

```bash
node server.js
```

- **本機管理後台**：`http://localhost:3000/admin`
- **區網電視連線**：`http://denHome.local:3000/tv`（內建 `lib/mdns.js` 廣播，可透過 `MDNS_HOST` 環境變數自訂名稱）
- **Windows 防火牆**：右鍵 `open-firewall.bat` →「以系統管理員身分執行」（放行 TCP `3000` 與 UDP `5353`）

---

## Android TV 遙控器操作說明

| 畫面 | 按鍵 | 功能 |
| :--- | :--- | :--- |
| 片單 / 選集 | 方向鍵（上下左右） | 移動焦點卡片 |
| 片單 / 選集 | OK / Enter | 開啟劇集或立即播放 |
| 播放中 | 左 / 右鍵 | 倒退 / 快轉 15 秒 |
| 播放中 | OK / Enter | 暫停 / 繼續播放 |
| 播放中 | 上鍵 | 顯示操作列（上/下一集、切換雲、網頁模式） |
| 播放中 | 下鍵 / 返回鍵 | 立即隱藏操作列或返回選集 |

---

## 第二階段：Android TV 混合薄殼 APK（`android-tv/`）

`android-tv/` 為專屬 Android TV / 小米電視的混合薄殼專案：

- **架構**：WebView 直連 `https://tvapp-sage.vercel.app/tv`（片單與選集介面隨雲端自動更新）＋ **原生 Media3 ExoPlayer 硬解播放 `.m3u8`/`.mp4`** ＋ **原生去廣告網頁模式**。
- **APP 免密碼直連**：透過專屬 `X-TVAPP-Key` 標頭經 `/api/auth/app-entry` 自動簽發 Session Cookie 進入電視端，一般瀏覽器仍需輸入網站密碼（可選於 Vercel 環境變數設定 `APP_CLIENT_KEY` 自訂金鑰，需與 `android-tv/.../AppConfig.kt` 同步）。
- **編譯好的 APK**：`android-tv/app/build/outputs/apk/debug/app-debug.apk`（也可用 Android Studio 直接開啟 `android-tv/` 資料夾編譯）。
- **安裝到電視**：將 `app-debug.apk` 透過 USB 隨身碟、「Send Files to TV」或 `adb install -r android-tv/app/build/outputs/apk/debug/app-debug.apk` 傳到小米電視安裝即可在電視桌面看到 **TVAPP** 圖示。
- **重要**：本機修改 `public/tv.js`、`lib/auth.js`、`lib/app.js` 後，需 `git push origin main` 讓 Vercel 重新部署，電視端 APK 才會啟用原生 ExoPlayer 橋接與免密碼直連。
