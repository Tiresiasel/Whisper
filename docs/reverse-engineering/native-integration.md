# Typeless macOS 原生集成静态逆向

## 结论与边界

已完成安装包中 7 个原生文件的架构、依赖、导出符号和字符串清点，并为 5 个系统集成 helper 保存 arm64 反汇编。JavaScript FFI 边界、全局按键广播、Accessibility 上下文采集、选中文本的复制回退，以及输出文本的剪贴板粘贴路径，均有可定位静态证据。**这不是完整 Swift 源码恢复，也没有进行应用运行、按键注入、权限修改、用户数据读取或功能等价验证。** Native 二进制仅被 file、nm、otool、strings 读取。

JS 证据使用 audio_pipeline 子任务生成的 `evidence/audio-decoded/main/index.js`。下文“字符偏移”指此派生文件中 Python 字符串的零基位置，不是原始混淆文件字节偏移。原始文件仍保存在 `extracted/dist/main/index.js`；解码映射位于 `evidence/audio-decoded/main/index.map.json`。反汇编地址为 arm64 Mach-O 虚拟地址，不是文件偏移。通用 Mach-O 的 strings 输出可能逐架构重复，因此精确原生定位优先使用符号名和反汇编地址。

## 文件与职责

| 文件 | 静态可确认的边界 | 关键 arm64 导出地址 |
|---|---|---|
| libKeyboardHelper.dylib | 监听键盘、目标快捷键、设备枚举、重置按键状态 | startMonitor 0x10274；updateTargetShortcuts 0xfc9c；getKeyboardDeviceList 0x1047c |
| libContextHelper.dylib | 前台应用/窗口、焦点元素、可见文本、周边文本、增强辅助功能 | getFocusedAppInfoAsync 0x34a0；getFocusedElementInfoAsync 0x7f78；getFocusedElementRelatedContentAsync 0x88c4 |
| libInputHelper.dylib | 选中文本、光标状态、模拟复制、纯文本/富文本插入、退格 | insertText 0x66d8；insertRichText 0x6b64；getSelectedTextBySimulateCopyAsync 0x894c |
| libUtilHelper.dylib | 音频静音/恢复、设备枚举、权限检测、设备 ID、合盖状态、启动应用 | checkAccessibilityPermission 0x3e34；getAudioDevicesJSON 0x61cc；getDeviceId 0xa948 |
| macosCheckAccessibility | 独立进程查询辅助功能信任状态 | main 0x100002c64 |
| libopuschunk.dylib | 持续会话的 WAV 分块 Opus 编码 | libopuschunk_session_create 0xdf0；session_encode_wav_chunk 0xf84 |
| libopusenc.dylib | Ogg Opus 编码接口和 Opus 底层算法 | ope_encoder_create_callbacks 0x4b1c；ope_encoder_write_float 0x5378；ope_encoder_drain 0x65b8 |

## 按键如何进入应用

`main/index.js` 字符偏移 305450 附近定义 macOS KeyboardHelper 包装器：通过 `createRequire(import.meta.url)("koffi")` 加载 `libKeyboardHelper.dylib`。FFI 注册 `bool KeyboardCallback(int32_t, char*, int32_t, int32_t, char*)`，并绑定 `updateTargetShortcuts(char*)`、`resetPressingKeycodes()`、`startMonitor(callback)`、`processEvents()`、`stopMonitor()`、`setWatcherInterval(double)`、`getKeyboardDeviceList()`。回调最后一个字符串解析为 JSON 按键数组，以 keyCode 去重/比对按下状态。三个整数同为 -8888 表示监控重启通知；同为 -9999 清空按键状态。见 `native-js-keyboard.txt`。

`bf()` 在 macOS 返回直接 FFI 包装器 ff，在 Windows 返回子进程包装器 wf。因此虽然包内出现 `keyboard-helper-child-process.js` 及重连逻辑，**不能说当前 macOS 主路径通过该子进程监听键盘**。见 `native-js-keyboard-service.txt` 中 `function bf()`。

原生 arm64 反汇编在 0x4d00、0xf95c 调用 CGEventTapCreate；0x4d80、0xf9f0 调用 CGEventTapEnable；IOHIDManagerCreate/CopyDevices 见 0x9850/0x9918。字符串保留 `KeyboardMonitorHardwareEvents.swift`、`KeyboardMonitorSoftwareEvents.swift`、`ShortcutDetector`、`tapDisabledByTimeout` 和 Karabiner 虚拟键盘标识。可确认有多个事件监听路径和设备枚举；准确事件拦截条件、全部布局兼容逻辑尚未逐分支恢复。

默认 macOS 快捷键为 Fn（dictationMode）、Fn+Space（askAnythingMode）、Fn+LeftShift（translationMode）、Ctrl+Cmd+V（pasteLastTranscript）。这是安装包默认配置，不是读取到的用户当前配置。见字符偏移 120350 及 `native-js-default-shortcuts.txt`。主进程 Cf 以 16ms 节流、50ms 周期补同步，将状态发到多个窗口的 `global-keyboard` 通道，并触发 `onPressKeyboardKeys`。录音状态机如何区分长按、切换、取消，需与 renderer 音频子系统联合解释，不能仅从此处断言。

## Accessibility 上下文契约

`native-js-context-ffi.txt` 对应字符偏移 273900–281035。ContextHelper FFI 回调类型为 `void CStringCallback(str)`。导出绑定包括 `getFocusedAppInfoAsync(int32_t, callback)`、`getFocusedElementInfoAsync(int32_t, callback)`、`getFocusedVisibleTextAsync(int32_t, int32_t, callback)`、`getFocusedElementRelatedContentAsync(int32_t, int32_t, int32_t, callback)`、`setFocusedWindowEnhancedUserInterface() -> int32_t`。回调包装为 Promise，解析 `{data, meta}`，保留 status、error_code、is_timeout、duration_ms 等质量字段，并处理 binding_timeout 和 binding_internal_error。

应用上下文字段包括 app_name、app_identifier、window_title、window_position、process_id、app_path、window_id、app_type、browser_context.page_title/page_url/domain，以及按需 visible_screen_content。焦点信息包含角色、标识、可编辑状态、边界、选中文字、光标前后及输入区域前后的内容。JS 的 `collectFullContext` 包含 blacklist 检查和采集质量字段；`prepareAccessibility` 调用增强 UI，再等待 30ms。见 `native-js-context.txt`（字符偏移 297700–305500）及原生 ContextHelper 的 `AXEnhancedUserInterface`、`AXFocusedApplication`、`AXFocusedUIElement`、`AXDOMIdentifier` 等字符串；反汇编 0x6b9c 等存在 AXUIElementSetAttributeValue 调用。

这表明应用能把当前编辑场景作为上下文采集，不能单凭这些函数推断每次都会采集、上传全部可见文本，也不能据此认定其服务端具体如何使用上下文。黑名单实际返回内容、当前用户开关及一次真实会话的数据范围未读取。

## 选中、复制、插入与剪贴板

`native-js-input.txt` 对应字符偏移 281035–291500。输入 FFI 明确绑定 `int32_t insertText(const char *text)`、`int32_t insertRichText(const char *html, const char *text)`、`int32_t deleteBackward(int32_t count)`；读取接口为 `getSelectedText(int32_t) -> str`、`getCurrentInputState(int32_t) -> str`，以及 `getSelectedTextBySimulateCopyAsync(int32_t, callback)`。JS 的插入包装器带 isInserting 并发保护，原生返回 1 后等待 500ms。返回 1 仅是该调用的成功约定，不能证明目标应用最终正确接受文本。

选中文本先尝试 AX 读取；当未禁止复制回退且结果为空时，调用模拟复制异步方法（JS 字符偏移 302653）。原生保留 AXSelectedTextRange、AXSelectedTextMarkerRange、AXStringForTextMarkerRange，并导入 AXUIElementCopyParameterizedAttributeValue。这解释了对不同编辑控件采用不同读取途径的能力边界。

**纯文本输出实际走剪贴板加模拟粘贴路径，而非简单地对每个字符逐字打字。** arm64 `insertText` 在 0x66d8 跳转 Swift 实现，之后调用 performTextInsertion；该实现 0x6930 调用 savePasteboard，0x6944 取 generalPasteboard，0x6958 prepareForNewContentsWithOptions，0x6994 写 NSPasteboardTypeString，0x69c0 写 transient 类型，0x6a40 writeObjects，0x6a74 调用 simulatePasteCommand。富文本实现从 0x6ddc 起同样保存剪贴板并写入纯文本及另一富文本类型，再在 0x6f74 调用 simulatePasteCommand。对应 restorePasteboard 函数地址 0x8490，调用/跳转见 0x76f4、0x9340、0x93d0、0xc2a0、0xc650。

原生保留 `findKeyCodeForCharacter`、`getKeyboardLayoutMapping`，并导入 TISCopyCurrentKeyboardInputSource、UCKeyTranslate、CGEventCreateKeyboardEvent、CGEventSetFlags、CGEventPost。simulatePasteCommand 的字符串明确为查找 V 键码。这支持“按当前键盘布局模拟粘贴，并保存/恢复剪贴板”的静态结论；恢复时序、并发剪贴板变更的所有分支和实际目标应用兼容性仍未动态验证。

## 权限与设备辅助

独立权限程序 `_main` 在 0x100002c74 调用 AXIsProcessTrusted。JS 字符偏移 571906 使用 execFile 调用它，stdout.trim() 等于 `true` 时判为授权，失败时回退 UtilHelper.checkAccessibilityPermission。Cf 启动前也检查 Electron isTrustedAccessibilityClient(false)。此分析没有实际执行这些程序或调用权限函数。

UtilHelper 的静态职责还包括 CoreAudio 设备/静音管理、设备合盖状态、启动应用。其字符串和符号显示设备 ID 有 Keychain 与本地缓存两个来源；这里只记录实现存在，不读取实际 ID、缓存或 Keychain。native 文件不是本地语音识别模型：已识别的音频库职责是 Opus 编码，未从本子系统发现 ASR 推理入口；关于整包有无 ASR 模型应结合完整资源清点结论。

## 已完成与待恢复

本报告足以作为重建 macOS 输入层的接口规格和关键路径依据：快捷键监听、上下文读取、复制回退、文本/富文本粘贴、设备与权限辅助。下一步若要声称行为等价，需要对目标编辑器、键盘布局、辅助功能拒绝/超时、剪贴板同时变更、录音取消和进程恢复进行受控验证。当前没有恢复完整 Swift 算法源码，也没有重新编译这些库，更没有证明服务端模型、提示词或转写质量能够复制。
