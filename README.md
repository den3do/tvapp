# TVAPP — Android TV 追劇清單鎖定網站與混合薄殼 APP

這是一個零依賴（免 `npm install`）的 Node.js 全端網站系統，搭配專屬 **Android TV / 小米電視混合薄殼 APK**（`android-tv/`），專為解決 **Android TV 瀏覽器難點擊、網頁廣告多、每次都要重找播放線路（哪一個雲）** 的痛點而設計。

> 完整操作、環境設定與排解說明請參閱中文記事本文件：[使用手冊.txt](使用手冊.txt)

---

## 線上正式網址（免開電腦）

- **總入口**：https://tvapp-sage.vercel.app/
- **手機 / 電腦管理後台**：https://tvapp-sage.vercel.app/admin
- **小米電視 / Android TV 觀看端**：https://tvapp-sage.vercel.app/tv
- **登入驗證頁**：https://tvapp-sage.vercel.app/login

---

## 核心架構

- **Vercel Serverless（香港節點 `hkg1`）**：`vercel.json` 指定香港節點，讓手機直接透過雲端解析 `gimyai.tw` 劇集與各「雲」線路，並提供 `/api/stream-proxy` 串流代理備援。
- **GitHub Secret Gist 永久同步**：透過 `GIST_ID` 與 `GITHUB_TOKEN` 將鎖定片單、指定雲線路與觀看進度儲存於私人 Gist (`watchlist.json`)。
- **全站密碼保護 + APP 免密碼直連**：
  - 網頁瀏覽器受 `lib/auth.js` 保護：登入後簽發 90 天 `HttpOnly` Session Cookie，連續錯誤 5 次鎖定 10 分鐘。
  - **TVAPP Android TV APK** 透過專屬 `X-TVAPP-Key` 標頭經 `/api/auth/app-entry` 自動簽發 Session Cookie，開啟 APP 免輸入密碼直達片單。
- **Android TV 10-foot 遙控器端 (`/tv`)**：高對比方向鍵（D-pad）焦點導覽、自動記憶續播秒數、播完 5 秒倒數自動接續下一集；在瀏覽器走 HLS.js，在薄殼 APK 內自動透過 `window.AndroidTVBridge` 切換至原生 Media3 ExoPlayer 硬解播放。

---

## 環境變數（Vercel / 本機 `.env`）

| 變數名稱 | 說明 | 備註 |
| :--- | :--- | :--- |
| `GIST_ID` | GitHub Secret Gist ID | 雲端片單資料庫識別碼 |
| `GITHUB_TOKEN` | 具 `gist` 權限的 GitHub Token | 僅設定於 Vercel / `.env`，勿寫入程式 |
| `ADMIN_PASSWORD` | 網頁版存取密碼 | 預設值見 `lib/auth.js` |
| `SESSION_SECRET` | Session 簽章金鑰（選填） | 未設定時會自動衍生金鑰 |
| `APP_CLIENT_KEY` | Android TV APP 免密碼金鑰（選填） | 若自訂需與 `AppConfig.kt` 同步 |
| `MDNS_HOST` | 本機區網 mDNS 名稱（選填） | 預設 `denHome`（`denHome.local`） |

---

## Android TV 混合薄殼 APK（`android-tv/`）

`android-tv/` 為專屬 Android TV / 小米電視的 Kotlin 混合薄殼專案（`com.tvapp.shell`）：

- **MainActivity (`MainActivity.kt`)**：全螢幕沉浸式 WebView 透過 `/api/auth/app-entry` 帶 `X-TVAPP-Key` 免密碼直連 `/tv`，支援 `CookieManager` 持久化、離線重試畫面、防休眠與首頁雙擊返回鍵退出。
- **原生播放器 (`PlayerActivity.kt`)**：基於 AndroidX Media3 `ExoPlayer` 硬解 `.m3u8` / `.mp4`，支援直連失敗自動切 `/api/stream-proxy`（`ResolvingDataSource` 僅對自家網域附加驗證標頭）、自動續播秒數、±15 秒快轉倒退、遙控器 OSD 與 5 秒倒數下一集。
- **去廣告網頁模式 (`WebFallbackActivity.kt`)**：攔截常見廣告網域與彈窗，支援 HTML5 全螢幕播放。
- **編譯好的成品 APK**：`android-tv/app/build/outputs/apk/debug/app-debug.apk`

### 安裝到小米電視 / Android TV
- **USB 隨身碟**：將 `app-debug.apk` 複製到隨身碟（可改名為 `TVAPP.apk`），插上電視開啟檔案管理安裝。
- **無線傳檔**：手機與電視皆安裝「Send Files to TV」無線傳送後直接安裝。
- **ADB 指令**：`adb install -r android-tv/app/build/outputs/apk/debug/app-debug.apk`

### 自行修改與重新編譯
- **Android Studio**：開啟 `android-tv/` 資料夾，待 Gradle Sync 完成後點 **Build → Generate App Bundles or APKs → Generate APKs**。
- **命令列（PowerShell）**：
  ```powershell
  $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
  cd android-tv
  .\gradlew.bat assembleDebug
  ```
- **雲端同步提醒**：修改 `public/tv.js`、`lib/auth.js`、`lib/app.js` 後，需 `git push origin main` 讓 Vercel 重新部署，電視端 APK 才會套用最新邏輯。

---

## Android TV 遙控器操作說明

| 畫面 | 按鍵 | 功能 |
| :--- | :--- | :--- |
| 片單首頁 | 方向鍵 / OK | 移動焦點卡片 / 進入劇集選集 |
| 片單首頁（APK） | 返回鍵連按兩次 | 退出 TVAPP |
| 選集頁 | 方向鍵 / OK / 返回鍵 | 選集播放 / 返回片單首頁 |
| 播放中 | 左 / 右鍵 | 倒退 / 快轉 15 秒 |
| 播放中 | OK / Enter | 暫停 / 繼續播放 |
| 播放中 | 上鍵 | 顯示操作列（暫停、上/下一集、切換雲、網頁模式、返回選集） |
| 播放中 | 下鍵 / 返回鍵 | 立即隱藏操作列（操作列隱藏時按返回鍵則退回選集頁） |

---

## 本機備用啟動（區網模式）

需要 Node.js >= 18：

```bash
node server.js
```

- **本機管理後台**：`http://localhost:3000/admin`
- **區網電視連線**：`http://denHome.local:3000/tv`（內建 `lib/mdns.js` 廣播）
- **Windows 防火牆**：右鍵 `open-firewall.bat` →「以系統管理員身分執行」（放行 TCP `3000` 與 UDP `5353`）
