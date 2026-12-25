# ChatGPT 套餐与语音识别接入核验

核验日期：2026-10-13。此文件记录官方支持范围与建议架构；尚未实现登录、发出推理请求或验证本账号 entitlement。

## 套餐接入确实可行，但有范围

OpenAI 于 2026-09-28 发布的 Sign in with ChatGPT 官方示例明确支持符合条件的 Plus/Pro 用户，将套餐用于第三方应用的合资格 AI 请求。当前对象包括开源项目、本地运行的个人项目和部分私有应用，因此自建本地语音工具存在官方接入路径。不能把它概括成任意应用、任意模型和任意 API 都可共用额度；具体账号与模型仍需成功请求验证。[官方示例](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)

首次连接需要用户在浏览器登录并批准应用使用套餐。应用应管理自己的 OAuth 登录资料、刷新流程及安全本地存储。不要读取或搬用 Codex 桌面应用的私有凭据。官方同时提供 Codex app-server 接入方案：应用向子进程传入自己的授权 token，由 app-server 调 Responses API；也可以直接集成 Responses。这里的重点是获得 ChatGPT plan usage 授权，不是通过修改 Typeless 的请求地址自动取得额度。[app-server 官方说明](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)

## 音频识别需要独立一层

官方当前限制明确排除 audio/video input 与 transcription API，且这些限制同时适用于直接访问和 Codex app-server。因此通过这一套餐通道传音频给 Codex 进行转录，目前不可行；把它包成工具调用也不改变音频服务本身的授权与计费。[官方限制](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

使用云端 OpenAI 转录时，应单独配置 API 平台凭据与对应计费，调用音频转录接口，再将文本交给使用 ChatGPT 套餐的整理模块。无需为了这一步购买另一份 Codex 订阅。[转录 API](https://developers.openai.com/api/docs/guides/speech-to-text)

也可以在本机运行 ASR，省去云端语音 API。whisper.cpp 是支持 macOS、Apple Silicon 和离线推理的候选；选择什么模型以及中英混说、专名准确率、延迟是否合格，需要在本机测试，不能预先承诺达到 Typeless 效果。[whisper.cpp 项目](https://github.com/ggml-org/whisper.cpp)

## 针对这次逆向的实现建议

建议让替代应用分成三个可替换组件：本地录音与系统输入层、ASR 识别层、文本整理层。前两者通过明确接口传递音频与原始转录，第三者使用 ChatGPT OAuth 套餐完成去口头语、标点、语气、翻译等处理。识别层支持本地模型和独立云 API 两种后端，允许逐步对比准确率与等待时间。此方案是依据已发现客户端结构提出的设计，不是声称 Typeless 采用相同后端。

对于最小听写闭环，使用 Responses 即可，不必为文本润色启动拥有文件/终端工具的完整 agent。真正需要 Ask anything 的工具执行时，再为它单独配置权限与行为。当前尚未进行登录或接入，因此这里只确认技术路径，不声称已连接你的额度。
