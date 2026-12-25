# Typeless 2.8.2 音频与云端协议静态逆向

## 范围与结论

本报告仅分析已提取的应用包代码；没有启动目标代码、录音、读取用户历史/凭据、抓取流量或调用 Typeless 服务。**已证实客户端具备本地录音、音频压缩、上下文采集、实时 WebSocket 发送、整段 HTTP 备用上传、结果落盘/交付的完整编排；语音识别和最终改写结果由服务端返回。应用包本身不能恢复服务端模型、提示词、训练数据或结果质量。**

下文“已证实”意指代码中直接可见，不表示已经做过动态验证。文件相对项目根目录；`evidence/audio-*.pretty.*` 是静态恢复字符串/Prettier 格式化副本，可按行号定位。原始 `extracted/dist/` 保持不变。

## 证据处理方法

`evidence/audio-deobfuscate.py` 从 JS 字面量字符串表、纯整数算式和解码器索引恢复静态字符串；只对 Python AST 中的数值、四则运算、一元符号求值，没有执行/eval 目标 JavaScript。已解码 main/index.js（9,608 处）、两 worker（163/166 处）和 preload/index.mjs（129 处）；每个 `.map.json` 记录原文件的零基 Unicode 字符偏移。renderer 关键文件的字符串本已明文，仅局部变量被改名。Prettier 成功解析并输出证据副本，不等于功能测试。未将代码中携带的签名常量复制进报告。

## 录音和快捷键状态机

**已证实** floating-bar 使用 XState 风格的 actor/state machine：`idle → initializingForTapOrHold / initializingForHandsFree / initializingForTranslation → awaiting_long_press_or_tap → recording_active → stopping → finishing / idle / error`。录音 actor 在初始化入口即可开始采集，实际语音会话在 `recording_active` 入口发出 start 消息；这种次序保留按键后的早期音频。模式为 `voice_transcript`、`voice_command`、`voice_translation`；HTTP 分别映射为 `transcript`、`ask_anything`、`translation`。证据：`audio-floating.pretty.mjs:4779–4900, 7370–7515, 7106–7186`。

录音时长计时常量是 9 分钟，最后 1 分钟进入倒计时提示，到时触发 RECORD.TIMEOUT。socket 空闲定时器为 1 小时。证据：`audio-floating.pretty.mjs:4800–4804, 4910–4954, 6886–6905`。

## 本地音频链

**已证实** Chromium `getUserMedia` 获取麦克风，默认单声道、16-bit 请求，echoCancellation/noiseSuppression/autoGainControl 默认关闭。AudioContext 默认 16,000 Hz，实际采样率读取运行中 context，因此不能把所有设备实际输入固定断言为 16 kHz。AudioWorklet `typeless-audio-capture` 聚合每 1,024 个 Float32 samples 发一次 transferable buffer；多输入通道求均值下混为 mono；停止时先 flush 剩余样本，再发 `recording:stopped`。renderer 将 Float32 clamp 至 [-1,1] 并转成 Int16，写 RIFF/WAVE PCM16 mono。证据：原文件 `extracted/dist/renderer/static/js/C7lI2ZxR.js:3–144`；`audio-renderer.pretty.js:13485–13575, 13687–13738, 16933–16960, 17071–17194, 17348–17415`。

**已证实默认网络音频块是 3 秒，不是 worklet 的 1,024 samples 或录音 API 的默认 1 秒。**floating actor 每 100 ms tick 检查缓存，按 `En()` 的默认 3,000 ms 切完整 WAV 块，停止时另发送尾块。`debug_audio_chunk_interval` 可覆盖切块间隔，未读取实际设置。切块可选 overlap，默认 0。证据：`audio-floating.pretty.mjs:5123–5128, 6895–6904, 7187–7238`；`audio-renderer.pretty.js:16863, 17348–17400`。

启用 `enabledOpusCompression` 时，renderer 通过 IPC 调 main 的 chunkSessionWorker，使用 Koffi FFI 调 `libopuschunk_session_create/set_complexity/encode_wav_chunk/destroy`。参数为 32,000 bps、VBR 标志 1、complexity 9，sample rate/channels 在建立 session 时传入。worker 当前只保留一个活动编码 session，新建会销毁旧 session；每块输入为完整 WAV bytes，输出作为 audio/ogg Blob。renderer 用两个编号 Map 保证输入和发送顺序，chunk index 从 1 开始。证据：`audio-chunk-worker.pretty.js:140–225, 273–346, 360–440`；`audio-floating.pretty.mjs:6190–6287, 6480–6514, 6721–6750`。

main 的连续编码 worker pool 为单 worker；显式 start/end timeout 2,000 ms、encode timeout 1,350 ms，idle timeout 60 秒，超时可导致 worker 重启和整段降级。不要混同 pool 的默认 taskTimeout 300 秒与显式任务 override。证据：`audio-main.pretty.js:14208–14398`。

备用整段压缩另有 `opusWorker.js`：32 kbps、20 ms frame、VBR、mono、signal auto；buffer 过小时 native -5 触发最多两次扩大一倍重试；buffer 模式失败转文件模式，并在该 worker 后续会话中记住文件模式选择；临时 WAV/OGG 最后清理。证据：`audio-opus-worker.pretty.js:156–165, 292–382, 385–434, 440–466`。

## 实时会话协议

**已证实**默认 API 域名为 `https://api.typeless.com`，实时地址形如 `wss://api.typeless.com/ws/rt_voice_flow?v=<客户端版本标识>&t=<封装鉴权材料>&m=0`。renderer 从 main 的 auth IPC 获取访问 token；URL 构造还使用时间戳、用户 ID、设备材料和客户端签名/编码辅助函数。报告不包含实际用户 token，也不提供私有服务调用脚本。证据：`audio-main.pretty.js:137`（格式化文件可搜索常量 Bi）；`audio-renderer.pretty.js:12509–12532, 12582–12630`。

客户端 JSON 消息类型可见：`start_audio`、`replace_audio_context`、`end_audio`、`ping`、`set_mode_config`、`set_selected_text`、`set_audio_chunk_info`。这里只证明枚举和调用点，不能把枚举中的每一项都当成本版每次必发的消息。证据：`audio-renderer.pretty.js:12476–12507`。

`start_audio` 的确定字段包括 `audio_chunk_time`、`audio_sample_rate`、`audio_metadata`、`device_id`、`mode`；编排层再加 `locale`、`audio_id`、`audio_context`、`client_metadata`，可补 `device_name`。audio_metadata 包含 duration、format、bitrate、channels、sample_rate、codec、variable_bitrate、bit_depth、need_merge；初始 WAV/PCM，在压缩开启时改为 OGG/Opus。证据：`audio-floating.pretty.mjs:6480–6515, 6698–6719, 7106–7148`。

每个压缩音频块在发送二进制 Blob 前先发 JSON `set_audio_chunk_info`，字段为 `audio_id`、`index`、`size`、`duration`；只有 audioId 和 duration 存在才发块信息。关闭压缩时可直接发送 WAV Blob。连接未 ready 时排队，flush 时要求 connectionId 与 audioId 都匹配，避免旧会话泄漏到新会话。证据：`audio-renderer.pretty.js:12682–12784, 13206–13230`；`audio-floating.pretty.mjs:6721–6750`。

`end_audio` 包含 `user_over_time`、`send_time`、`audio_time`、`total_duration`、开始/停止时间、diff、mode、两种首帧/麦克风延迟指标；翻译模式附 `set_mode_config:{mode:'translation',parameters:{output_language}}`。client_metadata 含 `need_weak_network_downgrade` 和 `taking_longer_alert_delay_ms`。时间戳会根据服务端差值校准；发结束前等待待压缩/发送块赶上（最多 10 秒），并保存历史。证据：`audio-floating.pretty.mjs:6450–6472, 6620–6719, 7150–7186`。

**已证实上下文不是单纯音频。**会话初始会采集当前应用/输入上下文；后续可通过 `replace_audio_context` 替换光标/选择文本等状态，语音命令另处理 selected_text，翻译另处理 output_language。audio_context 经 main 的 `rsa:encrypt` 封装：优先服务端提供的公钥 + RSA-OAEP SHA-256 包裹随机 AES key，正文 AES-256-GCM，输出 `_encrypted/_v/_type/_key/_data`；缺配置或错误另走 fallback 编码。不能据此声称端到端加密或“服务端看不到内容”，因为服务端持有解密能力。证据：`audio-renderer.pretty.js:12148–12186, 12668–12680`；`audio-main.pretty.js:4546–4625`；`audio-floating.pretty.mjs:6478–6650`。

服务端消息有两种被接受的 envelope：`{K: type, V: payload}` 或 `{msg_type: type, data: payload}`。`transcription` payload 中 text/chunk_index 被加入临时转录列表；`audio_processing_completed`、`refine_completed`、`refine_selected_text` 汇入同一完成处理，主要输出 `audio_id/refined_text`，并可携带 `delivery/user_prompt/web_metadata/external_action`。`received_audio_chunk_count` 触发确认计数、server_t 校时；重要通知可中断会话；多类 error 统一传向状态机。证据：`audio-renderer.pretty.js:13232–13496`。

## 结束、重试与 HTTP 备用路径

**已证实不是单一 WebSocket 调用。**收到 end_audio 后客户端同时准备 WS promise 和 fallback promise。通常先发 WS end，同时开始整段压缩，但等延迟达到阈值才 HTTP 上传；先成功的路径赢，WS 成功会 abort HTTP；完成 audio_id 集合用于避免重复交付。弱网络降级可跳过 WS end，并立即走 HTTP。证据：`audio-renderer.pretty.js:12866–13058`。

默认延迟基数 6,000 ms；实际阈值 `6000 + ceil(total_duration_seconds/30)*500 + ceil(selected_text_length/1000)*500`，最后一项仅 voice_command 的初始选中文本适用。未确认块累计达到 2 个可触发弱网降级。小于 0.5 秒且没有音频块的会话可直接结束为空结果。压缩失败也会标记长音频/弱网降级。证据：`audio-renderer.pretty.js:12188–12189`；`audio-floating.pretty.mjs:6162–6184, 6195–6210, 6620–6658`。

HTTP 为 `POST /ai/voice_flow`，multipart body 包含 `audio_id`、映射后的 mode、`audio_file`（audio/ogg）、`audio_context`（加密/封装后 JSON）、`audio_metadata`、可选 user_over_time/send_time/device_name、is_retry、parameters。语音命令 parameters 可含 selected_text；翻译含 output_language。请求 timeout 40 秒。成功读 `data.refine_text`，可附 delivery/user_prompt/web_metadata/external_action/debug；important_notification 可被转为 paywall/interruption。证据：`audio-main.pretty.js:22962–23111`。

用户显式重试会先从历史拿 audio、需要时压为 OGG，再同一路径上传 `isRetry=true`，最后清理临时 OGG。获取历史音频时存在最多 5 次、200/400/600/800/1000 ms 的递增等待。常见 socket 关闭码 1000/1001/1005/1006/1012/3001 被映射为可降级网络错误；鉴权错误需停止；特殊时间校准码可触发限速重连（10 秒门槛）。证据：`audio-renderer.pretty.js:12797–12865, 13102–13201`；`audio-main.pretty.js:23144–23202`。

## 可以重建与不能声称恢复的部分

**可以依据客户端证据独立重建**：按键/录音状态机、浮窗反馈、PCM/WAV/Opus 音频链、块发送队列、会话 metadata、上下文适配器、错误和重试/竞速机制、最后文本写回的接口，以及把云端转录/改写服务替换为自己有权使用的模型供应商。协议和代码证据足以做替代客户端的工程规格。

**当前未知**：Typeless 服务端 ASR 厂商/精确模型、是否多模型路由、音频 VAD/降噪/分段算法、上下文裁剪与实际 prompt、个性化训练/词典权重、语音命令工具执行策略、服务端原文保留与完整后端删除策略、推理时延/质量的真实数据。客户端仅能证明收到转录和 refined_text，不能倒推出使用 OpenAI、Whisper 或某个 GPT 型号；也不能证明任一自建替代方案能“完全相同”。无需接入 Typeless 私有接口即可独立实现同类产品。

## 验证状态

已完成：静态字符串表恢复；main、preload、两 worker 输出及原字符偏移映射；关键 renderer / floating-bar / worker 格式化；调用点、字段、阈值跨文件交叉检查。未完成也未声称完成：动态录音/端到端测试、私有服务请求验证、完整后端恢复、最终替代应用实现。
