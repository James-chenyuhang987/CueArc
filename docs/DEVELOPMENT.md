# CueArc 开发与配置

[返回首页](../README.md) · [更新日志](../CHANGELOG.md) · [使用指南](USER_GUIDE.md) · [符号作曲服务契约](SYMBOLIC_COMPOSER_API.md)

下文命令从项目根目录执行。先按[快速开始](../README.md#快速开始)创建 Python 虚拟环境并安装依赖。

## 本地开发

开发时保留两个终端。第一个运行 FastAPI，第二个运行 Vite。若已用启动脚本开启 CueArc，可以直接沿用它的后端。

```bash
.venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 3000 --no-proxy-headers
```

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

访问 [Vite 开发页](http://127.0.0.1:5173/)。Vite 会代理项目 API、音频、曲目和 WebSocket 到本机 3000 端口。打包网页用 `npm --prefix frontend run build`，之后重启后端，通过 [3000 端口](http://127.0.0.1:3000/) 使用完整应用。

访问 [服务状态](http://127.0.0.1:3000/api/health) 时，`backend` 为 `ok` 表示主服务已启动。`generation_backend_ready` 单独反映分轨生成服务是否就绪。它为 `false` 时仍可练习、玩关卡、使用本地写谱。

### macOS 双击启动

默认端口 3000 不可用时，启动器会在 3010 至 3019 中选择可用端口。3001 和 3002 保留给旧版服务。桌面安装版会检查实际连接和绑定结果，再核对本次启动标识。常用端口全部占用时由系统分配临时端口。启动日志 `backend.log` 在应用数据目录中。要固定端口，源码版运行 `CUEARC_PORT=3020 bash "打开 CueArc.command"`，桌面版从「文件 → 打开作品与配置目录」打开数据目录，在 `config.env` 中填写 `PORT=3020`。浏览器按端口区分本地存储，切换端口后请确认校准值和插件开关。

## 音乐与模型

| 使用场景 | 设置方法 | 数据流向 |
| --- | --- | --- |
| 本地写谱演奏 | 无可用本地 AI 时默认「标准模式」。在「设置 → 作曲与音源」选规则作曲和内置音源。 | 本机生成音符，读 SoundFont 渲染每条 WAV。可导出 MIDI。 |
| 本地音频生成 | 在「模型下载」安装 ACE-Step，新建项目选「本地 AI 模式」。 | CueArc 把提示词与所需参考音轨交给指定的 ACE-Step 服务。 |
| 订阅模型 | 在「设置 → 模型与权重 → 语言模型」[选择 ChatGPT 或 Gemini 订阅](USER_GUIDE.md#使用-chatgpt-或-gemini-订阅)，登录并测试。 | 通过本机 Codex CLI 或 Antigravity CLI 发送对话、项目摘要或谱面。凭据由客户端管理。 |
| 语言模型 API | 选择「API 密钥」，填写地址、模型名和专用 API 密钥。TrueMaaS 的地址为 `https://truemaas.com/v1`。 | 启用助手、编配或语言模型写谱时，相应的对话、项目摘要或谱面会发给该服务。 |
| 天琴音频生成 | 启动前设置 `GENERATION_BACKEND=tme`、`TME_APP_ID` 与 `TME_APP_KEY`，按需覆盖 `TME_API_URL`。 | 提示词与音乐参数发送至天琴。优先用 ffmpeg 转码，也可用支持 MP3 的 libsndfile。天琴模式不支持局部重绘。 |

### 语言模型连接测试

`GET /api/llm/config` 返回当前接入方式 `provider`。旧配置默认使用 `api`。切到 `chatgpt`、`gemini` 或 `builtin` 时保留 API 配置，两个订阅的模型名分开保存。API 模式的 `ready` 要求配置完整且地址获准。订阅模式检查本机客户端及登录状态，实际权限和额度以请求结果为准。

订阅使用支持非交互模式的新版 [Codex CLI](https://developers.openai.com/codex/noninteractive/) 或 [Antigravity CLI](https://antigravity.google/docs/cli/headless/)。将对应的 `codex` 或 `agy` 可执行文件安装到 PATH、用户的 `.local/bin` 或项目虚拟环境的可执行文件目录，Windows 使用原生 `.exe`。Mac 也会检查常见应用目录。登录后，CueArc 通过标准输入传入请求。每次使用独立的临时工作目录，限制命令和工具权限。客户端本身的账号设置、额度和记录策略仍适用。

`GET /api/llm/subscriptions/{provider}` 只检查登录状态，`POST /api/llm/subscriptions/{provider}/login` 启动官方授权流程。保存订阅时先测试，最多等待 60 秒。测试失败不会启用候选模型，也不会改用已保存的 API 密钥。

`POST /api/llm/test` 使用本机保存的配置发送一条固定短句，不携带项目、乐谱或对话记录。API 密钥模式下，TrueMaaS 使用 Responses，其他服务使用 Chat Completions，测试超时为 20 秒。所有接入方式的测试都计入语言模型调用限额。

设置页和助手用 `X-CueArc-Config` 标明配置版本，版本变化时忽略旧结果。助手只提交当前配置下的对话记录。若其他窗口已更改配置，`POST /api/agent/chat` 返回 409，前端更新状态，保留问题供用户重新发送。未配置模型时，内置问答使用课程和操作说明，无需调用助手接口。测试结果 `last_test` 仅保留在本次服务运行中。打开设置或刷新页面只读取状态，不会自动产生新调用。

### 本地 ACE-Step

桌面版和本机源码版在 Apple 芯片 Mac、Windows x64 和 Linux x64 上提供自动安装。Intel Mac 可以使用标准模式。自动安装需要网络，实际推理受显存、内存与驱动影响。网页版只展示桌面版入口。

- 左栏「模型下载」读取 `GET /api/acestep/install`。仅当本机用户明确确认后，`POST /api/acestep/install` 才会启动安装。`POST /api/acestep/install/pause` 暂停任务，已下载的模型数据留在本地。再次确认后会校验并续传。
- [ACE-Step 源码](https://github.com/ACE-Music/ACE-Step-1.5)、[模型文件](https://huggingface.co/ACE-Music/Ace-Step1.5) 和 uv 的版本、长度与校验值见 [ace_assets.py](../backend/ace_assets.py)。模型约 10.1 GB，包含 Turbo、VAE、文本编码器和 5Hz LM。安装器使用 uv 准备 Python 3.11 和锁定的依赖。运行环境需要额外空间，按页面估算预留。
- 自动安装位置为 `~/.local/share/cuearc/cuearc-ace-1.5-turbo/engine`，安装日志在上一级目录的 `setup.log`。基础安装器只复用校验通过的文件，独立于已有 ACE-Step 目录。若指定了 `CUEARC_ACESTEP_DIR`，自动安装目录与指定目录并列。
- 检测到已运行的服务时直接使用。默认按服务报告的型号给 Turbo 使用 8 步，Base 使用 64 步。设置 `ACESTEP_INFERENCE_STEPS` 可覆盖。

已有的 Apple 芯片 Mac 安装默认从 `~/.local/share/cuearc/ACE-Step-1.5` 读取 `.venv/bin/acestep-api`，并检查 `checkpoints` 中的 Turbo 或 Base、VAE 和 Qwen3 Embedding 文件。启动器会优先选择 `acestep-v15-turbo`，缺少 Turbo 时自动回退到 `acestep-v15-base`。安装在其他位置时，用 `CUEARC_ACESTEP_DIR` 指向 ACE-Step 根目录。

使用本机默认地址 `http://localhost:8001` 或 `http://127.0.0.1:8001` 时，进入分轨生成页会按需调用 [start-acestep.command](../scripts/start-acestep.command) 启动 MPS 版 ACE-Step。默认优先使用 Turbo，缺少 Turbo 时使用 Base，也可以在「设置」中提前启动。CueArc 按设备和已有权重选择 5Hz LM。可以设置 `CUEARC_ACESTEP_INIT_LLM=false` 关闭，或者设置为 `true` 强制开启。退出 CueArc 时只停止由它启动的模型。设置 `CUEARC_ACESTEP_AUTOSTART=0` 可关闭自动启动。Windows 和 Linux 使用安装目录中的 Python 启动模型。自定义服务地址或关闭自动启动后，请自行管理模型服务。

`GET /api/health` 只检查状态。若 `acestep_state` 为 `starting`，等待生成页自动刷新。启动失败时点「重新启动」，本次运行日志在 `~/Library/Logs/CueArc/acestep-managed.log`。日志可能包含提示词，请勿直接分享。端口冲突时请确认 8001 上运行的是 ACE-Step。

### 自动配置

`GET /api/acestep/install?refresh=true` 重新检测本机，普通查询复用上次硬件检测，每次重新读取磁盘和文件状态。`device.profile` 表示推荐上限，`next_lm` 表示下次启动的选择，`/api/health` 的 `acestep_lm` 来自正在运行的服务。新建项目仅自动选择本机默认地址。关闭 `auto_quality` 后新建项目默认写谱，此项与作曲器偏好一起存储。

以下为 CueArc 的推荐条件，容量按 GiB 计算。具体推理能力还受驱动、并发程序和曲长影响。

| 推荐配置 | Apple 芯片统一内存 | Windows / Linux x64 第一张 NVIDIA 显卡 |
| --- | --- | --- |
| Turbo 主模型 | ≥ 16 | 显存 ≥ 8 且内存 ≥ 15 |
| 加载 1.7B | ≥ 20 | 显存 > 12 且内存 ≥ 15 |
| 优先加载 4B | ≥ 32 | 显存 ≥ 20 且内存 ≥ 30 |

未达到条件或无法检测时优先写谱。已运行并就绪的本机服务可直接使用。缺少对应权重时使用较小的兼容模型或只加载主模型。设备检测不会触发下载。

`POST /api/acestep/install` 需要 `confirmed: true`。首次安装加 `include_boost: true` 会先校验基础包，再下载 [4B](https://huggingface.co/ACE-Music/acestep-5Hz-lm-4B)。已有安装加 `boost: true` 只下载增强包。4B 在当前安装的 `checkpoints/.cuearc-4b-partial` 续传，文件通过校验后统一改名。遇到同名目录保留原文件。Mac 首次完整安装建议预留约 23.5 GB。

### 纯器乐与音轨降噪

本机 ACE-Step 1.5 用歌词栏识别纯器乐。默认请求只传 `[Instrumental]`，乐器和奏法放进 `prompt`，有参考轨时另传 `track_name`。不要在标记后追加乐器名。本机 5Hz LM 可继续编曲，器乐请求关闭提示词改写。传入明确歌词的调用保留原文。

`POST /api/projects/{project_id}/instruments/{instrument_id}/noise-reduction` 接收 `take_id` 和布尔值 `enabled`。仅支持当前的 `text2music`、`lego` 和 `repaint` 版本。首次开启时由 `reduce_stem_noise` 分块处理，核对当前版本后再原子写入对应的 `.clean.wav`。原文件始终由 `audio_file` 指向。`playback_file` 先选合拍版或原版，再根据 `noise_reduced` 选择该版本的降噪副本。缺少降噪文件时重新读取项目会关闭降噪。

浏览器用接口返回的 `url` 加载音频。同一版本切换降噪时按当前播放位置交叉淡化 25 毫秒。摄像头只申请视频，桌面首页和 Vite 的开发与预览服务器都返回 `Permissions-Policy: microphone=()`。

### 项目时长、段落与节拍

「文件」和「构型」共用 16、48、120、180 秒预设和自定义秒数输入。以 `total_duration` 为准，缺失时读 `segment_duration`，保存时同步两者和兼容分类 `duration_mode`。同一项目的手动编辑、时长更改和构型应用按顺序写入。模型响应期间若用户调整了时长或构型，旧响应会被拒绝。

更改时长时按累计比例调整 `formation.sections`，总和与 `formation.global.total_duration` 一致。应用构型不会反向覆盖项目秒数。仅同长度的音轨参与参考、试听和指挥，写谱蓝图也按时长保留。切回原时长可恢复原有音轨和分谱。分轨音频按采样帧对齐，模型返回的音频缺少超过 0.2 秒时保留原版本并提示重试。

固定节拍会把项目 BPM 传给 ACE-Step，并补充稳定速度的生成指令。写谱按四分音符 BPM 和拍号分母计算每拍时长，末小节可以不完整。`score_blueprint.sections` 的 `start_bar` 和 `end_bar` 用于小节编排，`start_time` 和 `end_time` 保留精确秒数，规则写谱按音符起点应用强弱走向与各声部参与度。WAV、MIDI 和钢琴卷帘以 `exact_duration` 为终点。

项目与构型的 `time_signature` 表示开头拍号，`meter_changes` 记录后续变化。每项形如 `{"at":10,"time_signature":"3/4"}`，`at` 为全曲音乐秒数。相邻相同拍号合并，情绪段落不重置小节。手动选过拍号后，`meter_edited` 让换模板沿用草稿。前后端分组约定见 `frontend/src/lib/meter.ts` 和 `backend/meter.py`。换拍、变速或改时长后，参考音轨、合奏、重绘和指挥会检查音轨版本，蓝图随节拍方案和时长一起恢复。

变拍分谱用 `bar_grid` 标明各小节的四分音符坐标和分母，音符时值以所在小节的分母音符计。音频模型逐个换拍区间生成，参考音轨按同一区间裁切。多段本机 ACE-Step 每段多请求 4 秒且至少请求 10 秒，裁掉额外尾部，按累计帧数拼接，接缝两侧各淡化 6 毫秒。任一区间失败都不写入部分版本。拍号元数据记录生成目标，模型的实际节奏可能不同。

### 模型原版与合拍版

本机 ACE-Step 根据服务报告的型号选择任务。Turbo 和 SFT 独立生成各声部，Base 可用 `lego` 参考已有声部。2/4、3/4、4/4 和 6/8 发送专用拍号字段，所有拍号均在提示词中写明分组、重音顺序和小节时长。每个生成区间单独计算段落起伏、高潮、休止与参与度。提示词无法保证模型实际演奏的节奏。

`backend/ensemble.py` 从模型音频分窗估计音高与旋律走向，按项目调性、和弦与声部音域选音，用本机 SoundFont 重奏。打击乐参考原轨能量。音色和部分音符会改变。`meter.pulses` 和前端 `createMeterTimeline` 采用相同的可判定大拍。各声部依照同一时间表安排音头与段落强弱，保留各自的参与度，叠加余响后按拍校准均方根响度。明确休止的段落静音。

`POST /api/projects/{project_id}/ensemble` 接收布尔值 `enabled` 和当前匹配节拍的模型音轨 `take_ids`。切换时停止试听。后台先准备整组文件，再核对版本和构型，统一更新 `ensemble_file` 与 `ensemble_enabled`。版本冲突返回 409。构型变化或副本缺失时整组退回原版。新音轨默认尝试合拍，已明确关闭的项目保留选择。写谱和演示音轨不参与。

局部重绘从模型素材取源。原合拍副本仍可用时，重绘后保留其选区外的采样。项目导出始终保留原件，启用时还包含对应的合拍和降噪副本。

### 现场指导与逐拍反馈

「输出」使用单次播放时间轴，曲末不再预告或判定下一轮的首拍。各声部从零同步起播，最长播到项目时长。最后一个音源发出 `ended` 时，`useConductor` 停止采集并显示结算卡。手动停止或重开后，旧音源事件失效。每次开始都创建新的判定器。「浏览」试听仍按原有方式循环。

指挥页和判定共用 `PlaybackClock`，按 Web Audio 的变速曲线积分，补偿设备、移调及手动校准延迟。6/8 的识别与演示按两大拍计算，5/8、7/8、5/4 按各组时长驱动。手型与教学共用 `handTechnique` 和 `wristPatterns`。

摄像头优先使用 `captureTime`，缺失时用 `presentationTime`。舞台使用 `liveIctus` 在回弹初段确认落点，已有的三帧能确定弧底时用抛物线顶点细化时刻。低帧率、掉帧或弧底太平时沿用实测帧。教学的完整轨迹判定保持原样。按动作时刻回查拍位，每个大拍最多计一次。两个命中窗口分别取实际拍长的 20% 和 41%，上限为 ±90 和 ±190 毫秒。

换拍前末拍不足一挥的 70% 时，`meterPosition` 把它并入上一挥的回弹，保留原始时间轴与拍号切换时刻。独立短区间的首拍有单独的最短时长。判定使用乐谱编号 `serial`，示范用 `motionSerial` 触发闪光。`measureProgress` 只返回本小节可判定的挥拍，长度包含末拍的预备时间。进度条按各段占比划分，音频排程及延迟补偿期间保持在起点。

`ConductJudge` 比较最近两个连续拍间隔的总时长与乐谱时长，避免把长短拍当成变速。原速跟拍时，参考近期的惯常偏差和抖动，连续向同一方向偏离才驱动变速。漏拍、换拍和换手会断开取样窗口。速度修正只改变后续播放，当前拍按实际落点评分。

单帧出现多个判定时，`previousMisses` 将漏拍带到当前结果下方。最后一次判定保留整场累计数据，实时提示消失不影响统计。`performanceFeedback` 按完美 100、命中 70、未命中 0 取平均，四舍五入，非全完美最高 99 分。没有判定时返回 `null`。建议取自累计偏差次数。

现场跟踪独立于课程校准。单手打拍时可用 `swapHands` 交换主手和表情手。`ExpressionJudge` 只跟踪表情手高度，按段落与强弱方向评价渐强和渐弱。手型图解不参与评分。

双手打拍时，`DualBeat` 分别检测两只手腕的拐点。`DualJudge` 镜像左手横向坐标，分别计算判定、连击与速度，共用同一条音乐时钟，同一拍只触发一次舞台闪光。右手优先带速，缺席时由左手接续。某只手移出识别区或失去跟踪超过 350 毫秒时只清除这一侧的待判动作与临时调速。切换模式保留主手偏好和两种模式各自的成绩。视频流结束时停止演奏并保留结果。

分轨生成失败时保留原版本。未安装或自行管理服务时，可通过「生成演示音频」明确使用合成音轨。设置 `ALLOW_SYNTH_FALLBACK=0` 可隐藏演示选项，并禁用旧会话接口的合成回退。

```bash
ACESTEP_API_URL=http://127.0.0.1:8001 ALLOW_SYNTH_FALLBACK=0 \
  .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 3000 --no-proxy-headers
```

### 写谱和音源

- `SCORE_COMPOSER` 可设为 `auto`、`algorithmic`、`llm` 或 `remote`。默认使用本地规则。选「自动」后优先使用已配置的语言模型，未配置时使用本地规则。远程作曲服务使用 [POST /compose_part](SYMBOLIC_COMPOSER_API.md)。
- `SCORE_RENDERER` 可设为 `auto`、`sf2`、`fluidsynth` 或 `builtin`。默认优先使用[随附音源](../backend/soundfonts/README.md)。自带播放器需未压缩的 SF2 文件。
- 界面中保存的偏好优先于环境变量。源码版默认写入 `output/score_prefs.json`。语言模型配置保存在 `.secrets/llm.json`，密钥以明文保存在本机，勿上传或粘贴到反馈中。

## 指挥与延迟

摄像头需要本机页面或 HTTPS。允许摄像头权限后，让手掌和手腕完整入镜。若耳机或音箱改变，重新运行「设置 → 指挥 → 音画延迟校准」。校准会调整判定时间，蓝牙设备本身的传输延迟仍然存在。曲目挑战直接调整录音播放速度，调整 BPM 也会改变音高。

### 右手指挥棒

设置只提供摄像头识别左右手和右手指挥棒两种输入。旧的手机偏好迁回摄像头。蓝牙配对由系统完成，前端在用户点击时通过 [WebHID](https://developer.chrome.com/docs/capabilities/hid) 授权已配对的右手柄。Electron 的 [设备选择](https://www.electronjs.org/docs/latest/tutorial/devices) 仅面向当前本机主窗口，系统蓝牙设置由隔离的 preload 打开。刷新后重新授权并校准，不自动占用设备。

- **传输**　[joyCon.ts](../frontend/src/lib/baton/joyCon.ts) 依据 [Switch 蓝牙报告说明](https://github.com/dekuNukem/Nintendo_Switch_Reverse_Engineering/blob/master/bluetooth_hid_notes.md) 分开发送输入模式、IMU、震动指令。WebHID 已拆出 reportId。标准 0x30 载荷的第 12 字节偏移开始，每组 12 字节，小端有符号加速度和角速度各三轴，最多三组，相邻 5 ms。0x21 回执和全零填充不能用于判拍。未知手柄仅展示诊断信息，不向它发送 Switch 指令。识别出的只读接口只接收 0x30。
- **连接**　[device.ts](../frontend/src/lib/baton/device.ts) 分开维护已打开、体感流、握持校准三个状态。体感按采样时间去重，定时检测与下一包到达时都检查是否断流超过 550 毫秒，避免恢复时继续上一轮。初始化完成后才开放震动测试。震动按命中触发，限时发送停止包。系统震动器仅在厂商和产品编号唯一匹配时回退。检查 0x48 回执或发送结果仍无法证明马达实际振动。诊断使用本机计数，不记录序列号或导出原始轨迹。
- **判拍**　[motion.ts](../frontend/src/lib/baton/motion.ts) 静止估计零偏，以一次下点和一次右扫建立局部正交轴。用回弹或停稳确认落点，按原转折时刻与音频时钟比较。震动期间抑制垂直触发，保留横向运动。指挥棒与摄像头分别保存延迟补偿和课程成绩。
- **课程与舞台**　[chart.ts](../frontend/src/lib/baton/chart.ts) 生成逐拍目标，示范和评分共用拍位与时值。[judge.ts](../frontend/src/lib/baton/judge.ts) 按课程计权，提前终止不出分。现场《古巴舞曲》沿用换拍时间线，使用四次命中落棒的力度评分渐强。

## 验证改动

以下命令适用于 macOS、Linux 和 Git Bash。Windows 上将 Python 路径改为 `.venv/Scripts/python.exe`。

```bash
.venv/bin/python -m unittest discover -s backend -p 'test_*.py'
npm --prefix frontend run typecheck
node --test desktop/*.test.cjs
frontend/node_modules/.bin/esbuild frontend/tests/*.test.ts --bundle --platform=node --outdir=build/tests --out-extension:.js=.cjs
node --test build/tests/*.test.cjs
npm --prefix frontend run build
```

启动本机页面后，以下脚本用独立的 Chrome 会话模拟手柄和连接异常，也检查设置返回、校准输入、切到后台、暂停轨迹和多挥复盘。请按启动器实际端口调整网址。静态站点可传入带路径前缀的预览地址。加 `--full` 会按实际时长走完整场排练、曲目挑战、现场演出与考试。

```bash
node frontend/scripts/check-baton.mjs http://127.0.0.1:3000/ --full
```

传感器单测会对示范轨迹求导并加入抖动和马达噪声，以不同采样频率和速度回放。测试不证明某款兼容手柄可用。实物验收需核对右柄装配、系统蓝牙配对、授权、静握约 1 g、下点与右扫、四次试挥、震动开关、断线和重连。可记录设备编号、报告类型、长度和帧率，勿收集设备序列号。

## 代码导航

| 位置 | 职责 |
| --- | --- |
| [frontend/src/pages](../frontend/src/pages) | 教学、关卡、项目与设置界面 |
| [baton](../frontend/src/lib/baton) · [camera](../frontend/src/lib/camera) · [gestureMusic](../frontend/src/lib/gestureMusic) · [teaching](../frontend/src/lib/teaching) | 追踪、关卡编排、评分和实时声音 |
| [backend/app.py](../backend/app.py) · [backend/project.py](../backend/project.py) | HTTP 接口、项目与音轨版本管理 |
| [generation_backend.py](../backend/generation_backend.py) · [score_gen.py](../backend/score_gen.py) | 分轨生成、写谱与渲染 |
| [assets/repertoire](../assets/repertoire) | 内置曲目的录音、总谱和 MIDI |
| [scripts/package](../scripts/package) | 冻结后端、组装资源、安装后冒烟测试 |
| [desktop](../desktop) | Electron 桌面窗口、DMG 和 Windows 安装器 |

## GitHub Pages 网页版

[Pages 工作流](../.github/workflows/pages.yml) 在主分支相关文件更新时构建。选择 GitHub Actions 作为 Pages 发布来源。部署目录只有 `build/pages/CueArc/`，与桌面版的 `frontend/dist/` 分离。按上文准备开发环境后可本地检查同一个站点。

```bash
npm --prefix frontend ci
PYTHON="$PWD/.venv/bin/python" bash scripts/pages/build.sh
.venv/bin/python -m http.server 5174 --bind 127.0.0.1 --directory build/pages
```

访问 [本机网页版](http://127.0.0.1:5174/CueArc/)。构建脚本从课程及考试定义生成练习音频、MIDI 与拍点数据，另为现场指挥生成五个声部。同步导出配器模板、13 个乐器采样库。浏览器按需加载，用 IndexedDB 保存项目和音轨。此构建不依赖桌面服务。用 Chrome 在另一终端运行 `node frontend/scripts/check-pages.mjs`，检查版本、教学、创作、导出、刷新恢复和更新通知。Pages 工作流在部署前运行同一检查。更改仓库名称时同步调整构建路径和网页链接。

## GitHub 构建

修改功能、交互、配置、安装或打包流程时，请在同一次提交中更新 [CHANGELOG.md](../CHANGELOG.md)。按日期倒序写明用户能感受到的变化，同一天的内容合并记录。推送到 `main` 时，如果产品代码有改动而更新日志没有变化，构建任务会给出提醒。

[打包工作流](../.github/workflows/release-build.yml) 在推送到 `main` 或手动运行时生成 Apple Silicon / Intel macOS DMG、App ZIP 和 Windows x64 安装程序。标签 `v*` 或 `M*` 会在所有架构的安装测试通过后发布 GitHub Release 和 SHA-256。桌面和前端的 package.json 版本应一致。

如果只有 Apple Silicon 任务未能分配到 GitHub 托管运行器，[自动重试工作流](../.github/workflows/retry-arm64.yml) 会在整次构建失败后等待 1 分钟再申请，第二次等待 3 分钟。可在原运行的尝试记录中查看结果。已完成的其他平台沿用原有产物，标签构建通过后继续发布。手动取消、已开始执行的任务和已有新构建的同名分支或标签不会自动重试。若第 3 次仍因容量不足失败，可在资源恢复后手动重跑 ARM64 任务。

安装版数据目录为 Mac 的 `~/Library/Application Support/CueArc/` 或 Windows 的 `%APPDATA%\CueArc\`。从应用「文件」菜单可打开目录。目录中的 `output/`、`.secrets/` 与 `config.env` 都需要独立备份。局域网证书路径为此目录的 `frontend/certs/`，可以在数据目录下执行 `bash scripts/dev-certs.sh`。不要把自己的密钥写入仓库里的配置模板。

本机可运行以下命令构建对应架构的安装包（需安装 Python 3.11+ 和 Node.js 24）。macOS 当前以临时代码签名构建，正式 Apple 公证需开发者凭据。

```bash
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix desktop ci
python -m pip install pyinstaller -r backend/requirements.txt
pyinstaller scripts/package/cuearc.spec --noconfirm
bash scripts/package/assemble.sh
npm --prefix desktop run package
```

桌面主进程从 [主仓库正式版](https://github.com/James-chenyuhang987/CueArc/releases/latest) 检查比本机更高的 `vX.Y.Z`。文件名由平台和架构决定。安装前校验 GitHub 资产摘要、`SHA256SUMS.txt` 和本地文件。更新偏好在用户数据目录的 `updates.json`，缓存位于 `updates/`。退出时 macOS 核对应用标识、版本和签名后在同一文件系统交换应用目录，Windows x64 调用 NSIS 静默升级。当前 Mac 包使用临时签名，尚无开发者公证。摘要校验依赖主仓库的发布权限，请妥善管理。源码启动器与 Pages 只提示页面更新。

发布前同步更新桌面和前端版本与 `docs/releases/<标签>.md`。打包测试分别验证指定端口、默认端口被占用时的自动启动，以及再次打开和退出。全部通过后，工作流发布两个架构的 macOS DMG 与 ZIP、Windows 安装程序和 `SHA256SUMS.txt`。独立的 [CueArc-Releases 下载仓库](https://github.com/James-chenyuhang987/CueArc-Releases) 从主仓库同名 Release 取回文件，校验后再发布。

源码版的项目、练习缓存、模型权重、本地证书和密钥目录均由 [Git 忽略规则](../.gitignore) 排除。备份作品请使用应用内的「文件 → 导出」。

### 推送前检查

在仓库根目录运行 `sh scripts/git-hooks/pre-push`，检查当前提交及其所有父提交是否包含本地输出、配置、证书或依赖目录。检查按路径进行，不能识别写在源码里的密钥。macOS 打包任务也会检查完整历史。

新克隆的仓库可以把[检查脚本](../scripts/git-hooks/pre-push)安装为本机 Git 钩子。以下命令适用于默认钩子目录为空的仓库。已有钩子时请将检查合并到现有脚本中。

```bash
cp -n scripts/git-hooks/pre-push "$(git rev-parse --git-path hooks/pre-push)"
```

若推送被拦截，先查看提示的提交。仅删除最新版本中的文件仍会保留早期副本。可从干净分支重新提交所需的代码和素材，避免把含本地数据的旧分支合并回来。
