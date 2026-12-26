<p align="center">
  <img src="resources/branding/WhisperDesk.png" alt="Whisper logo" width="120">
</p>

# Whisper · Mac 上的语音输入

简体中文 · [English](README.en.md)


如果你喜欢 Typeless 或 Wispr Flow 的输入方式，不妨试试 Whisper！带上自己的 OpenAI API Key，开口就能写。

**[下载 Whisper 0.18.1 · Apple 芯片 Mac](https://github.com/Ownhelm/Whisper/releases/download/v0.18.1/Whisper-0.18.1-macOS-arm64.zip)**　·　[首次设置](#开始使用)　·　[隐私说明](#你的隐私由你掌握)

<img src="docs/media/zh0.gif" width="100%" alt="从口述到成稿">

*交互示意 · 录音动效来自 Whisper，口述与输出为示例。*

<table>
<tr><td width="58%"><img src="docs/media/zh1.gif" width="100%" alt="说错了，直接改口"></td><td><h3>说错了，直接改口</h3>启用 <kbd>Fn</kbd> 后，按一下开始听写，再按一下结束。开启文字整理后，重复的词和口头禅会被去掉。</td></tr>
<tr><td><h3>用声音编辑文字</h3>选中一句话，按 <kbd>Fn</kbd> + <kbd>Space</kbd>，说「把明天换成周五」。选中的文字会原地更新。</td><td width="58%"><img src="docs/media/zh2.gif" width="100%" alt="用声音编辑文字"></td></tr>
<tr><td width="58%"><img src="docs/media/zh3.gif" width="100%" alt="说中文，写英文"></td><td><h3>说中文，写英文</h3>把目标语言设为英语，按 <kbd>Fn</kbd> + <kbd>左 Shift</kbd>，说「明天下午三点见」。译文直接填到光标处。</td></tr>
<tr><td><h3>每个应用，都有自己的写法</h3>给「信息」和「邮件」分别保存写作偏好。说同一句话，聊天里是简短的邀约，邮件里则是礼貌的询问。</td><td width="58%"><img src="docs/media/zh4.gif" width="100%" alt="每个应用，都有自己的写法"></td></tr>
</table>

## 开始使用

[下载安装包](https://github.com/Ownhelm/Whisper/releases/download/v0.18.1/Whisper-0.18.1-macOS-arm64.zip)，解压后将 `Whisper.app` 拖到「应用程序」。此构建使用临时签名，未经 Apple 公证，macOS 可能阻止首次打开。

**语音转写需要 OpenAI API Key。** 在首次设置向导里连接 OpenAI，授予麦克风和辅助功能权限。启用 `Fn`，或使用默认快捷键 `Control + Option + Space`，把光标放进输入框就能开始。

### 连接 AI 服务

**文字处理**可以使用 OpenAI API，也可以登录 ChatGPT，用已有订阅整理文字、翻译和回答问题。Whisper 还支持自带 DeepSeek 或 Google Gemini 密钥处理文字。只想保留原话，也可以关闭文字整理。

<p align="center"><img src="docs/media/zh-api.png" width="620" alt="服务提供方"></p>

### Fn 快捷键

| 操作 | 快捷键 | 用法 |
| :--- | :--- | :--- |
| 听写 | <kbd>Fn</kbd> | 再按一次，文字就会填到光标处。 |
| 翻译 | <kbd>Fn</kbd> + <kbd>左 Shift</kbd> | 说一遍，输出一种或两种语言。 |
| 提问或编辑 | <kbd>Fn</kbd> + <kbd>Space</kbd> | 直接提问，或先选中文字，再说「把明天换成周五」。 |

## 打造属于你的 Whisper

**说不清自己喜欢哪种风格？先看几版，再挑。** 打开「写作偏好」，对照同一段示例的三种写法。都不太像你，就点「再来一个」。有一版接近了，点「微调这版」，试试「再短一点，语气别太客气」。满意了再保存，只用在你选的应用里。

<img src="docs/media/zh-style.png" width="100%" alt="为邮件比较三种写法">

**你改过的字，下次用得上。** 如果你反复把「Get Hub」改成「GitHub」，Whisper 会从你在历史记录里保存的修订中学习这个拼写。中英文之间怎么留空格、聊天时句尾加什么符号，还有常用的人名和术语，Whisper 都能在这台 Mac 上记住。

**参考当前窗口。** 窗口里写着「Lisa Green」，你说「把链接发给丽莎」，Whisper 可以在本机核对名字，写成「把链接发给 Lisa」。这需要开启「听写上下文」并授权相应应用，无需截图。

**接着刚才的话题说。** 开启「参考听写历史」后，Whisper 会在本机查找过去一小时里的相关听写，帮文字模型分辨容易听错的词。配合「从修订中学习」和「本地修改记录」，你在授权应用里直接改过的拼写也能派上用场。

<details>
<summary>查看个人词典和「写作与学习」设置</summary>

<img src="docs/media/zh-dictionary.png" width="333" alt="个人词典">

<img src="docs/media/zh-context.png" width="100%" alt="写作与学习">

</details>

## 你的隐私，由你掌握

**你的隐私值得被尊重。** 个人词典、窗口原文和完整修改记录都留在你的 Mac 上。只有当你使用需要联网的功能时，Whisper 才会把该功能所需的内容发给相应的服务商。

**语音转写**需要将音频发送给 OpenAI。使用流式模式时，音频会边录边传。

**文字整理**会把本次转写、必要的任务选项和适用的写作指令发送给你选择的文字服务。生成或微调写法时，服务会收到内置示例和你的要求。

**历史参考**由你决定。只有开启「参考听写历史」后，Whisper 才可能在整理时附上最多两段相关听写和三组纠正词对。你可以随时删除本机的历史记录。

## 常见问题

**不用 Fn 也能听写吗？** 可以，默认快捷键是 `Control + Option + Space`。

**只登录 ChatGPT 就能听写吗？** 语音转写仍需要 OpenAI API Key。ChatGPT 订阅可用于文字整理、翻译和回答问题。

<details>
<summary>从源码构建</summary>

在安装了 Node.js 22.12 或更高版本和 Xcode Command Line Tools 的 Mac 上，进入项目目录运行以下命令。构建完成后，打开终端输出路径中的 `Whisper.app`。

```sh
npm ci
npm run build
```

</details>

## 支持 Whisper

如果 Whisper 帮你省下了一笔订阅费，不妨也送开发者一点 Token 吧。

## 许可

项目原创材料采用 [MITNC-1.0（MIT + NO CLAUDE）](LICENSE)，属于源码可用许可，并非标准 MIT 开源许可。根目录许可仅适用于项目权利人拥有或获授权重新许可的原创材料。第三方代码、依赖、素材、商标、数据集、论文、导入材料与用户内容保留各自权利和许可，不因本次变更而重新授权。详见[许可范围](LICENSE-SCOPE.md)。

内置 Sign-in with ChatGPT Devkit（含本地修改）仍遵循其[非商业许可](vendor/siwc-local/LICENSE)，不因根目录许可变更而获得商业使用权。
