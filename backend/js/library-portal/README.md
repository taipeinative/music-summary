# Library Portal

第一版曲庫入口網站。設計依據為 [portal.md](../../../doc/dev/portal.md)，保留 Library Manager 的資料編輯與審核流程，加入統一導航、查詢介面及交易稽核。

## 啟動

需要 Node.js 20+、已建立完整 `music_db/schema.py` schema 的 PostgreSQL，以及 Python 3.10+／psycopg 3。Portal 不會自動建立或遷移正式 schema。

```powershell
cd backend/js/library-portal
npm ci
npm start
```

開啟 `http://localhost:3001`，於 User Login 輸入資料庫連線。`PORT` 可覆寫埠號。Python 預設自動尋找，通常不需設定：放在文件資料夾的 `Python/music` venv 會被找到。只有要改用其他環境時才設定 `LIBRARY_PORTAL_PYTHON`。未設定時依序使用 `LIBRARY_MANAGER_PYTHON`、Portal 的 `.venv/Scripts/python.exe`（非 Windows 為 `.venv/bin/python`）、Windows 實際「文件」資料夾內的 `Python/music/Scripts/python.exe`、`USERPROFILE/Documents` 下同一路徑，最後才使用 PATH 中的 `python`。Windows 的文件資料夾透過系統查詢，因此支援移至其他磁碟；查詢失敗時繼續嘗試後續路徑。明確設定的環境變數優先，不因其無效而偷偷改用其他環境。Python 缺少時，普通瀏覽與 Node 編輯仍可使用，包含 Entry 的群組調整及未確認 Mapping；Mapping 確認（包括 Entry 編輯送出 CONFIRMED）仍需要 Python／psycopg。

連線資料保存在忽略追蹤的 `.env.local`，可用 `LIBRARY_PORTAL_ENV` 指定其他位置。欄寬、頁碼、篩選及外觀保存在瀏覽器 `library-portal:preferences`，版本為 `1.1`；登出只清除連線，不清除偏好。這是沿用單人、單一活動資料庫連線的應用程式，並非多人 session 服務。

Settings 的 High contrast 開關會加深主色、改用黑色文字與較深的邊框和焦點外框，灰色文字經由 `--text-soft` 變數、紅／綠／黃狀態提示經由 `--danger`／`--success`／`--warning` 系列變數一併加深（見 portal.md 3.5）。Auto complete edit metadata 預設關閉；啟用後使用目前連線帳號及沿用 Manager 格式的操作 reason，自動附入編輯請求，省略 metadata 確認視窗。資料與 changelog 仍由後端在同一交易提交。原有 1.x 偏好會保留並補上新設定預設值。

## 結構

| 檔案 | 責任 |
| --- | --- |
| `server.js` | Express 啟動與保留的業務編輯、合併及 detail handler |
| `src/portal-api.js`、`src/query.js` | `/api/v1` 資源、統一分頁、參數化篩選、排序及多語查詢 |
| `src/library-database.js`、`src/audit.js` | 唯讀預設、Node 交易、前後值稽核 |
| `src/python-client.js`、`src/python-worker.py` | Python 擁有同一交易的方案 B；含 Mapping 確認的 Entry 編輯使用同一條 Python 連線 |
| `src/audit-tables.json` | 受稽核的基礎表及邏輯主鍵白名單 |
| `public/js/portal-model.js` | 前後端共用的查詢欄位與偏好模型 |
| `public/js/portal-ui.js`、`public/portal.css` | 新導航、工具列、Settings、篩選視窗與偏好管理 |
| `public/app.js` | 既有領域表單、detail、欄寬及選取互動 |

## API

以下路徑均以 `/api/v1` 開頭；舊 `/api/tables` 等路徑不提供寫入別名。

| Method／路徑 | 請求／用途 |
| --- | --- |
| GET `/session` | 連線狀態及不含密碼的連線資訊 |
| POST `/login` | `{host, port, database, user, password}` |
| POST `/logout` | `{forget: true}`，關閉連線並清除儲存的連線資料 |
| GET `/summary` | 各基礎表總筆數；不套用 filter |
| GET `/albums`、`/artists`、`/songs`、`/entries`、`/sources`、`/mappings`、`/entry-groups`、`/issues`、`/history` | 下述統一清單契約 |
| GET `/{albums,artists,songs,entries,sources}/:id` | 詳細資料；Source 包含 `imported_count` |
| GET `/{albums,artists,songs,entries,sources}/locate/:id` | 在無篩選、ID 升序清單中的頁碼，接受 `pageSize` |
| GET `/issues/:issueId` | `{row}`，單筆 Issue |
| GET `/search/:type` | 保留編輯器的物件搜尋 |
| POST `/artists` | `{detail, changedBy, reason}`，新增藝人 |
| PATCH `/{albums,artists,songs,entries}/:id` | `{detail, changedBy, reason}`；detail 使用既有編輯表單的領域資料結構 |
| POST `/artists/:id/merge` | `{targetArtistId, changedBy, reason}`；`dryRun: true` 僅在此路徑表示不寫入的預覽 |
| PATCH `/mappings/:entryId/:songId/status` | `{status, changedBy, reason}` |
| PATCH `/mappings/status` | `{mappings: [{entryId, songId}], status, changedBy, reason}` |
| PATCH `/entry-groups/:groupId/status` | `{status, createSong?, songPlan?, changedBy, reason}`；從群組預覽新增歌曲仍在此流程 |
| PATCH `/entry-groups/status` | `{groupIds, status, changedBy, reason}` |
| GET `/entry-groups/:groupId/song-preview` | 建歌預覽；不寫入 |
| GET `/entry-groups/:groupId/entries/search` | 群組成員編輯器搜尋 |
| PUT `/entry-groups/:groupId/entries` | `{entryIds, originalEntryIds, changedBy, reason}`，包含舊成員比對 |
| PATCH `/issues/:issueId/resolve` | `{changedBy, reason}` |
| PATCH `/issues/resolve` | `{issueIds, changedBy, reason}` |

清單 query：`page`（預設 1）、`pageSize`（預設 100，1–500）、`search`（最多 200 字）、`language`（original／english／chinese）、`filters`／`sort`（JSON 陣列，每組最多 20 條），以及 `includeResolved=true`／`includeConfirmed=true`。

```json
{
  "filters": [{"field": "duration", "operator": "gte", "value": "3:00"}],
  "sort": [{"field": "artists", "direction": "asc"}]
}
```

上例為 JSON 值示意，實際透過 URLSearchParams 編碼為 query。欄位白名單見 `portal-model.js`。文字運算子為 `is/isNot/contains/notContains/matches`；數字、日期及 Duration 為 `gt/gte/eq/ne/lte/lt`；enum／flag／relation／missing 使用 `eq`；missing（Album／Artist／Song／Country／Entry／Group）的值為 Library care 的檢查鍵，只能篩選、不能排序。Flag value 使用十進位字串，避免高位元被 JavaScript 數字截斷。多條 filter 使用 AND，多值文字正向條件以任一成員符合為準，負向條件以所有成員不符合為準。

清單回應：`{page, pageSize, pageCount, total, resourceTotal, columns, rows}`。Albums／Artists／Songs 的每列另含 `preview_audio`（表格 ID 前播放鍵使用的試聽網址，沒有時為 null；規則見 [portal.md](../../../doc/dev/portal.md#1029-清單試聽按鈕與統一的圓環播放鍵2026-12-13)）。Album／Artist 列的播放鍵播完第一首後，以唯讀 `GET /albums/:id/previews`、`GET /artists/:id/previews` 取得的 `{ id, total, tracks: [{ songId, title, audio }] }` 依序續播（見 10.30）。`total` 是篩選後筆數，`resourceTotal` 是導航使用的全表筆數；空結果 `page=1, pageCount=0`，UI 顯示 `Page 0 of 0 (0-0 of 0)`。單筆 detail／mutation 保留領域物件回應；錯誤至少包含 `{message}`。Settings 僅使用 localStorage，沒有寫入資料庫的設定 API。

## 交易及第一版限制

所有實際編輯都需要非空字串 `changedBy` 與 `reason`。後端不採用前端給的 old/new 值。未帶稽核 context 的連線預設為 READ ONLY，包含 CTE 在內的寫入會被 PostgreSQL 阻止。

第一版在交易開始時依固定順序鎖定 `audit-tables.json` 的 24 張基礎表，以交易內 TEMP TABLE 保存原值；提交前在 PostgreSQL 比對每張表的逐列差異，寫入 `change_log`。涵蓋 cascade、關聯表與批次修改，不安裝 trigger，也不將全庫快照載入 Node/Python 記憶體。

這個策略會複製並掃描全表、需要暫存磁碟，且將寫入序列化。大曲庫的延遲可能明顯；尚未以正式資料量做效能驗證。鎖定等待上限 15 秒，清單查詢上限 15 秒，Python worker 整體上限 120 秒。未來可將快照縮小為已完整界定的受影響資料，但不能省略衍生變更。

Mapping 確認會呼叫既有 Python metadata 合併；Entry 編輯若包含 Mapping 確認，成員變動、確認及 changelog 全在 Python 擁有的同一交易內。其他 Entry 編輯由 Node 的 PostgreSQL 交易完成，資料與 changelog 一起提交或回復。worker 僅在自己的短生命週期 process 關閉舊手動 log／schema 初始化函式，不改寫共用 Python 模組或初始化腳本。schema 增減、複合鍵變更或 Python 合併邏輯更新時，必須更新稽核白名單並重跑故障測試。

沒有 operation_id 去重表，也不自動重試寫入。若連線在 COMMIT 之後、回應送達之前中斷，可能已成功提交；應先 Reload 及查閱 History，再決定是否重新操作。rollback／取消／預覽不記錄；沒有實際資料差異不產生 log。

## 測試

Gallery 提供唯讀 `GET /api/v1/gallery?mode=albums&groupBy=locale`。mode 為 albums／artists／songs，groupBy 依模式接受 locale／type／year、locale／tag、genre／locale／vocal／year。支援 search、language；初次回傳所有非空組別與每組前 24 張卡片。指定 `group=<key>&page=2` 讀取某組下一批。回應為 `{ mode, groupBy, groups: [{ key, label, depth, total, page, pageSize, rows }] }`，卡片包含 id、title、artwork、artists、year，Artist 另包含 album_count／track_count。分組規則見 [portal.md](../../../doc/dev/portal.md#107-gallery2026-10-05)。

分組連續播放使用唯讀 `GET /api/v1/gallery/queue`，參數同上並必須提供 `group`；回傳該組全部可播放預覽 `{ mode, group, total, tracks: [{ songId, title, audio }] }`，順序與卡片相同，Album／Artist 依曲目或發行日期展開並去除重複歌曲。規則見 [portal.md](../../../doc/dev/portal.md#1026-gallery-分組連續播放2026-12-07)。

Stats 使用唯讀 `GET /api/v1/stats`，回傳 `{ totals, played, counts, years, undated, countries, care }`；播放次數取每首歌最新快照，`played.plays`／`played.time` 依 songs／artists／albums／genres／languages／vocals／media／countries，`counts.songs`／`counts.time` 依 artists／albums／genres／languages／vocals／media／countries，各取前 10 名；time 為依歌曲長度加權的毫秒數。分組數字與 Gallery 一致；countries 為全部國家的藝人數；care 依實體（songs／albums／artists／countries／entries／entry_groups／entry_mappings／issues）回傳 total 與各檢查的通過筆數（有範圍的檢查另含 `<key>_of` 分母），檢查 SQL 定義於 `src/care.js` 並與 Missing 篩選共用；前端依實體分組，只列待處理項目，點擊開啟套用對應條件的清單。頁面下拉選單、By length 開關與 Artist locations 的 Map／Chart 選擇保存在偏好的 `views.stats`。地圖使用靜態 `public/data/world-map.json`，由 `node scripts/build-world-map.js <countries.geojson>` 從 QGIS 附帶的 world_map.gpkg 經 GDAL coverage 簡化後產生，步驟見腳本開頭。規則見 [portal.md](../../../doc/dev/portal.md#1027-stats-統計頁2026-12-07)。

Tools 頁的 Entries by artist 使用唯讀 `GET /api/v1/tools/entry-artists?match=authority,name`：已映射條目取映射歌曲的藝人，未映射條目依 Apple Music 藝人 ID 或唯一的藝人名稱／alias 比對，結果依藝人條目數排序；已映射條目顯示歌曲的藝人與專輯，並附 Apple Music、Spotify、SoundCloud、YouTube Music、Rate Your Music 連結按鈕；已映射歌曲或未映射 Apple Music 條目（raw_json 的 `songs[0].audio`）有試聽音訊時，條目列最左側有播放／暫停按鈕。比對規則在 `src/tools.js`，前端在 `public/js/tools-ui.js`，規則見 [portal.md](../../../doc/dev/portal.md#1028-tools-工具頁2026-12-08)。

```powershell
npm run check
npm test
# 真實 PostgreSQL 與 Python 測試（帳號需有 CREATEDB）
$env:PORTAL_TEST_DB = '1'
$env:PORTAL_TEST_ENV = 'D:/path/to/test-connection.env'
$env:LIBRARY_PORTAL_PYTHON = 'D:/path/to/python.exe'
# 若本機已有能自動找到的 Python 環境，另啟用不帶上述 override 的整合驗證：
$env:PORTAL_TEST_AUTO_PYTHON = '1'
npm test
```

測試 env 使用 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`。測試新建 `portal_test_<timestamp>_<pid>` 資料庫，使用專案 DDL 建立 schema，結束後刪除；不在指定的 DB_NAME 內增刪業務資料。請指定測試伺服器。`node test/preview.js` 可啟動含範例資料的 localhost:3005 預覽，Ctrl+C 清除該預覽的資料庫；登入狀態只保存在記憶體，不寫正式 `.env.local`。

完整測試情境、瀏覽器操作及驗收紀錄見 [test/Test.md](test/Test.md)。舊版測試已搬至 [Library Manager test](../library-manager/test/Test.md)。
