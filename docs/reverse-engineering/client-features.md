# Typeless 2.8.2 客户端功能与本地数据结构静态逆向

## 范围与可信度

仅检查应用安装包已提取的 JS/HTML 和 `/Applications/Typeless.app/Contents/Resources/drizzle/*.sql`，没有访问真实用户数据库、用户录音或凭据，没有启动目标代码、修改原应用或请求远程 API。下文“高”表示安装包有明确代码/DDL，“中”表示安装包文案或静态路径支持但未运行验证。客户端实现不等于云端实际行为，UI 宣传不构成隐私或合规审计结论。

代码定位使用 **0 起始 Unicode 字符偏移**，不是字节偏移。原始 renderer 在 `extracted/dist/renderer/static/js/`；主进程的解码副本是 `evidence/audio-decoded/main/index.js`（关联 `.map.json` 映射原始位置）。关键片段汇总到 `evidence/client-code-evidence.md`；1,030 条英文 UI 键值及原始偏移在 `evidence/client-en-ui-strings.json`；14 份原始迁移复制到 `evidence/client-drizzle/`。

## 页面和模式

安装包有六个窗口入口：`hub.html`（主面板）、`login.html`、`onboarding.html`、`floating-bar.html`（状态悬浮条）、`interactive-card.html`（AI result）、`sidebar.html`。各 HTML 的 module script 明确连接其 renderer。主面板静态导航为 `/dashboard`、`/history`、`/dictionary`，此外提供 Settings、Account、帮助中心、发布说明、移动端入口等菜单。**高**：Hub 的 `CHQBpmae.mjs` chars 7,720–8,120；**中**：菜单文案 `D7skS1wG.js` chars 141,753–142,834。

主要语音模式是听写、翻译、Ask anything。Ask anything 包括编辑选中文本、针对选中文本问答、普通问答/快速操作；历史把 `VOICE_COMMAND` 单独分组，答案模型含 `user_prompt`、`answer`、`webMetadata` 和 `selectedText`。**高**：Hub chars 7,265,624–7,266,000、7,271,000–7,272,150、7,420,750–7,421,550；**中**：英文 onboarding 文案 chars 161,888–163,481。具体外部操作及云端执行范围不能从这些文案确定。

macOS 默认快捷键：听写 `Fn`，Ask anything `Fn+Space`，翻译 `Fn+LeftShift`，粘贴上次结果 `Ctrl+Cmd+V`；Windows 默认对应 `RightAlt`、`RightAlt+Space`、`RightAlt+RightShift`、`LeftCtrl+RightShift+V`。主要模式文案要求按一次开始，再按一次结束。**高**：decoded main chars 120,300–121,010；**中**：`D7skS1wG.js` chars 146,359–146,960。默认绑定不是本机用户当前配置。

## 设置与个性化

`electron-store` 的 `app-settings` schema 明确包括快捷键绑定、麦克风设备列表/所选设备、首选内置麦克风、界面语言、语言自动检测/选择列表、开机启动、桌面悬浮条、交互音效、Dock 图标、历史保留时长、听写时静音其他音频、Opus 压缩、麦克风降级、GPU sandbox 开关、翻译目标/提示语言、外观偏好、版本迁移标记。静态默认值：开机启动/交互音效/Dock/静音/Opus/动态麦克风降级为 true，桌面悬浮条和自动语言选择为 false，历史时长 -1。**高**：original main chars 129,430–130,850，decoded main chars 121,010–122,370。

界面可设置浅色/深色/系统外观、界面语言和语言变体，翻译最多三个目标语言。个性化有启停、分类学习比例、总体比例等面板；关闭说明是停止学习写作风格并恢复非个性化表达。**中到高**：英语 UI 键值 chars 143,103–150,708，Hub chars 7,164,177–7,186,450 有分类 `category_id`/`learning_ratio` 和关闭按钮。文案称只学习抽象表达模式、零内容保留；静态客户端无法验证服务端是否按此执行。

## 词典

词典支持手动添加/修改/删除、批量删除、搜索，分 All/Auto-added/Manually-added 三类。自动添加的来源文案为用户的编辑更正。每条记录使用 `user_dictionary_id` 和 `term`，编辑先 trim，再检查空值和长度。**高**：Hub chars 7,339,880–7,341,260；**中**：英语文案 chars 114,999–120,340。

CSV 导入是原生文件选择器 → `.csv` 类型/文件大小检查 → 流式 CSV 解析 → 去空/去重 → 预览 → 以 200 词一批提交。确切本地限制为 **5 MiB、单词最多 100 个 JS 字符、最多 3,000 个唯一词**；含 NUL 拒绝；每行非空单元格超过一个拒绝；空行跳过；超长词被跳过；去重区分大小写。BOM/UTF-8 被支持。容量限制与服务端既有词典总量的关系仍须查远程 contract，不应把 3,000 直接宣称为账户总上限。**高**：decoded main chars 553,810–557,650；Hub CSV IPC chars 7,343,750–7,344,200，批量提交 chars 7,370,650–7,371,600。

## 历史、本地存储及云同步

历史有 All/Dictations/Ask anything 过滤、复制、删除、音频下载、重试失败或取消的转写、反馈和查看答案。本地保留选项文案为 Never、24 小时、1 周、1 月、1 年、Forever；默认 -1，0 表示不保留。下载对话框提供 wav/ogg/webm。**高**：Hub 的历史模式判断/菜单、decoded main chars 554,650–555,430；**中**：英语文案 chars 120,385–131,560。

云同步不是“所有数据天然只保存在本机”：此版本明确实现可选历史 Cloud Sync、上传/下载状态、组织策略、订阅边界、云端删除及保留时长。关闭同步的确认文案承诺删云端历史、各设备已有本地历史保留；开启云同步时删除记录会波及云和设备；配额满会清理最旧记录。Pro 结束或组织不允许时自动禁用的 UI 已存在。云保留界面选项为 Forever / 1 year，并检查组织 retention cap；这些是产品语义与本地分支，不能替代后端实际删除验证。**高**：Hub chars 7,419,410–7,426,260；**中**：UI chars 120,903–126,664。

安装包的 `drizzle` 迁移定义旧 `history` 和新 `history_v2` 两表。旧表含 refined_text/audio/audio_context/status/duration、edited_text/edited_text_status/edited_text_attempts、languages/detected_language、麦克风、AX text/html、应用信息和时间；后续增加本地音频路径、用户、调试/音频元数据、聚焦应用与网页 URL/domain/title、mode/mode_meta/client_metadata。一次迁移新增 audio_cloud_path 后下一次又移除；这仅说明本地 schema 演变，不证明服务端无音频。

新 `history_v2` 主键 id，字段包括 user_id、status、mode（默认 voice_transcript）、refined_text、duration、created_at/updated_at、audio_local_path/audio_metadata、app_version、mic_device/mic_device_info、client_metadata、mode_meta、debug_info、audio_context；后续增加 server_updated_at、sync_status（默认 pending_upload）、sync_attempt_count（0）、synced_from_cloud（false）。索引选择 completed 且正文非空的上传候选；0013 扩展为 **voice_command 且 mode_meta.ai_result.delivery = external，即使 refined_text 为空也可进入同步队列**。**高**：`client-drizzle/0011_pretty_magik.sql`、0012、0013 及旧迁移。

除 SQLite 外，代码声明了 electron-store 的 `app-storage`、`app-settings`、`app-onboarding`、`user-data`、`share-image-settings`、`transcription-history-sync-state`（stateByUserId）和 `transcription-history-sync-task`（taskStateByUserId）。onboarding 持久化完成/进度/模式提示和按用户 history_v2 迁移完成标记。**高**：decoded main chars 11,704、121,010、137,803、212,014、222,617、255,757、545,612；original main chars 147,040–148,145。这里只列代码 schema，没有读取实际存储。

## 订阅边界

安装包的 Free 价格卡明确列出有限字数、标准准确度/访问优先级，同时包含清理口语、翻译、Ask anything、个性化、个人词典、100+ 语言、按 app 调整语气、Whisper mode；Pro 卡为 Everything in Free + 无限字数、增强准确度、高峰优先、跨设备 Cloud Sync、团队管理/集中计费/团队使用分析。**高（价格卡确实如此渲染），不代表服务端 entitlement 审计**：`DvUhSfBn.mjs` chars 190,450–191,500 及 193,200–194,480。

Free 每周字数额度的显示依赖动态 WORD_COUNT；文案写每周一 07:00 UTC 重置。订阅存在月/季/年档。没有在本任务中读取账户额度、价格或改动订阅，不从文案推断现在的实际价格/限额。**中**：英语 UI chars 113,761–113,935、151,426–151,813。

## 权限、更新与遥测

macOS 权限分支含 Accessibility、Microphone，以及 screen-audio-capture（读取 screen 权限，通过 desktopCapturer 请求）。辅助功能用于收集聚焦 app 上下文和粘贴；麦克风为主流程必需。主进程每 2 秒检查辅助功能变更来启停输入监听。**高**：decoded main chars 574,010–576,300。存在屏幕权限分支不等于普通听写一定需要屏幕录制权限，也不证明本机当前授予了任何权限。

更新使用 electron-updater。构造时 `autoDownload=false`、`allowDowngrade=false`；IPC 有检查、下载、quit-and-install，以及显式静默检查下载分支。状态涵盖 idle/checking/has-available-update/up-to-date/downloading/downloaded/error。**高**：decoded main chars 592,400–599,000。autoDownload=false 不能解释为整个应用不会自动下载，因为另有静默路径。

主进程事件通过 `mixpanel:track-event` → `ft()` → `/app/metrics_mp`，包含事件键、client_user_id/回退 user_id、环境、平台、版本、locale 和事件数据；因此“无遥测”不成立。还初始化 Sentry：`sendDefaultPii=false`、sampleRate=1、tracesSampleRate=0.01，beforeSend 保留 exception/error/fatal 并过滤特定队列错误，每 30 秒上报主进程 RSS gauge。**高**：decoded main chars 181,250–182,410、610,419–611,520。关闭默认 PII 并不证明所有自定义事件无个人信息；静态分析不判断实际发送内容，未访问远程。

## 仍未知的边界

客户端不能恢复 ASR/LLM 真实权重、服务端提示词与优化、租户授权/额度判定、生产路由、删除保留实际行为、完整同步冲突策略、native helper 所有语义，也不能证明所有静态功能均已向此账户启用。此报告给出可据此独立实现的客户端需求与数据模型，不声称已完整复制 Typeless 全栈，更未绕过其订阅或认证。
