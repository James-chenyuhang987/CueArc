# 拍弧 CueArc

**用双手或指挥棒学指挥，亲手带领一支乐团。** 跟着光点练拍型，示意木管和铜管依次进入，再用渐强、渐弱和收拍完成一段排练。

**[打开网页版](https://james-chenyuhang987.github.io/CueArc/)** · **[下载桌面版](https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest)** · [最新发布说明](https://github.com/James-chenyuhang987/CueArc/releases/latest)

[指挥教学](https://james-chenyuhang987.github.io/CueArc/?page=teach) · [创作乐曲](https://james-chenyuhang987.github.io/CueArc/?page=file) · [指挥关卡](https://james-chenyuhang987.github.io/CueArc/?page=gesture-music) · [快速开始](#快速开始) · [更新日志](CHANGELOG.md) · [使用指南](docs/USER_GUIDE.md) · [开发与配置](docs/DEVELOPMENT.md) · [曲目与总谱](assets/repertoire/README.md)

![CueArc 乐团排练界面。光点示范如何用左手提示铜管进入，右侧可切换双手配合和右手单练。](docs/images/orchestra-rehearsal.png)

## 先指挥一首圆舞曲

打开[网页版](https://james-chenyuhang987.github.io/CueArc/)，点「八小节圆舞曲 · 3/4 拍」→「开始指挥」，允许摄像头访问。手放在胸前，跟着光点打出「下沉、向外带、提腕回中」。16 秒的八小节圆舞曲结束后会自动结算，再点「开始指挥」就能重新挑战。

**使用指挥棒**　进入「设置 → 指挥 → 指挥方式」，选择「右手指挥棒模式」。先把装在握把里的右手柄与电脑蓝牙配对，再回到 CueArc 点「连接蓝牙手柄」。需要兼容 Switch 六轴报告的右手柄。按提示校准后试挥四次、测试震动。设备未到时可以先打开第一课，点「播放示范」。详见[连接与判分说明](docs/USER_GUIDE.md#选择指挥方式)。

| 版本 | 适合做什么 | 需要准备 |
| --- | --- | --- |
| 网页版 | 课程、考试、三种关卡、浏览器写谱、多轨试听、指挥与 WAV、MIDI 导出 | 左右手模式需允许摄像头访问。指挥棒模式请用电脑 Chrome 或 Edge。作品保存在当前浏览器，无需密钥。 |
| 桌面版 | 支持本机项目管理与导出、AI 编曲、ACE-Step 分轨生成、摄像头或右手柄指挥 | 下载对应系统的桌面安装包。标准模式开箱即用，v1.5.0 起支持自动选配置与客户端更新。 |

## 没有本地 AI 也能用吗？

可以。没有本地 AI 时，新建项目会选择**标准模式**。在「构型」里选配器模板，CueArc 会按乐谱演奏各个声部，可试听、导出 MIDI、用摄像头或指挥棒指挥。无需安装 ACE-Step、配置大语言模型或填写 API 密钥。教学与关卡也可独立使用。

**本地 AI 模式**可以根据文字生成音轨。v1.5.0 起，新建项目会优先选择本机可用的 ACE-Step。手动选择优先，已有作品保持原样。想默认使用标准模式，可在「设置 → 设备与更新」关闭「优先使用最高可用配置」。

在左栏「模型下载」查看本机推荐。基础模型约 10.1 GB，设备和空间足够时会预选额外的 4B 音乐语言模型，合计约 18.5 GB，另需运行环境。确认后才会联网安装，支持暂停和续传。Intel Mac 可直接用标准模式。

[查看两种创作模式](docs/images/standard-mode.png) · [查看模型下载界面](docs/images/model-download.png) · [设备与更新](docs/images/device-updates.png) · [支持的平台和安装目录](docs/DEVELOPMENT.md#本地-ace-step)

## 在浏览器创作一首 48 秒的乐曲

1. 点金色「创作与指挥」→「新建项目」，选「中乐曲」，输入曲名，创建项目。
2. 点「4/4 → 第 10 秒转 3/4」，选「室内乐」，调整各段力度，点「应用到生成页」。
3. 在「高级」里选定 BPM，点「生成全部声部」→「去试听」→「播放全部」。也可逐件生成、下载单轨 WAV 或导出整份 MIDI。
4. 点「去指挥」，跟着光点挥拍。音乐结束自动计分，再次开始从零计起。

**找回作品**　用相同浏览器打开「指挥体验」→「已有项目」。清除站点数据会删除作品。网页和桌面各自保存项目。网页版和未配置语言模型的桌面版都可用内置课程问答，训练页可预览参数。需要自带模型或完整项目备份时使用桌面版。

**查看版本**　左上角显示版本号。「设置」中可查看发布构建的提交编号。桌面应用从 v1.5.0 起默认在启动时和每 6 小时检查正式版，后台下载并校验，正常退出时安装。可在「设置 → 设备与更新」关闭自动更新或立即检查。旧版需先手动升级一次。网页和源码启动器在页面资源变化时提示刷新。

## 第一次可以怎么玩

| 想做什么 | 从哪里开始 | 试一试 |
| --- | --- | --- |
| 学会指挥 | 指挥教学 → 基础教学 | 15 课从四拍、二拍、三拍到一拍，再按模式练左右手配合或起棒与收棒。摄像头课程的二拍真人示范可切换「大挥幅」和「原幅」。「对镜练习」可定格手型或跟着示范做动作。跟练时可随时开关动作指导。四拍、二拍、三拍课可直接进入对应的拍型挑战。 |
| 练习变拍与乐句 | 指挥教学 → 进阶教学 | 7 课从 6/8 的两大拍开始，练习换拍、5/8 和 7/8 分组、切分音进入与延长后的再起，最后指挥 8 小节变拍小品。 |
| 练习拍型 | 指挥体验 → 手势作曲或指挥关卡 | 从 76 BPM 二拍开始，跟着编号完成四小节。也可选择三拍或四拍。 |
| 指挥一场排练 | 乐团排练 | 摄像头模式可选双手配合或右手单练。先打四拍，再在胸前提示声部进入，控制渐强和渐弱，最后收拍。 |
| 挑战一首乐曲 | 曲目挑战 | 跟《华盛顿邮报进行曲》的真实录音打 6/8 拍，连续 32 小节。每小节挥两大拍。用左手或右手棒提示进入、控制力度，最后收拍。 |
| 指挥自己的作品 | 首页 → 创作与指挥 | 按五步动画完成新建、构型、生成、试听和指挥。可沿用设置中的指挥方式。 |

**回看录像**　课程跟练和关卡默认同步录下挥拍画面和练习伴奏，可在开始前关闭。对镜动作练习可手动录像，打开「听示范」即可录入伴奏。不录麦克风声音。只在当前页面内存暂存最近一段，不上传，刷新或关闭页面即清除。

**关卡按所选设备计分。** 左右手模式用摄像头，右手指挥棒模式用手柄的陀螺仪。开始前可以先看动作预览、调整速度。在「设置 → 外观 → 挥拍尾焰」可试挥四种效果，默认使用冰蓝彗星。

教学、手势作曲和本地规则写谱都无需 API 密钥或 ACE-Step。在线徒手示范需要联网，离线时可看手型动画或打开本地视频。视频来源见[第三方声明](THIRD_PARTY_NOTICES.md)。

## 快速开始

### 下载桌面版

| 适用电脑 | 下载安装包 | 安装与启动 |
| --- | --- | --- |
| Mac · Apple 芯片（M 系列） | [macOS Apple Silicon (.dmg)](https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest/download/CueArc-macOS-arm64.dmg) | 打开 DMG，将 CueArc 拖入「应用程序」，再双击打开。 |
| Mac · Intel 芯片 | [macOS Intel (.dmg)](https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest/download/CueArc-macOS-x64.dmg) | 打开 DMG，将 CueArc 拖入「应用程序」，再双击打开。 |
| Windows 10 / 11 · 64 位 | [Windows 安装程序 (.exe)](https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest/download/CueArc-Windows-x64-Setup.exe) | 双击安装，完成后从桌面 CueArc 图标或开始菜单启动。 |

Mac 需使用 macOS 14 或更新版本。安装包包含独立桌面窗口、本地服务和音源，无需另外安装浏览器、Python 或 Node.js。通过应用菜单「文件 → 打开作品与配置目录」可备份作品及个人配置。旧 ZIP 版升级方法和首次开启系统提示的处理方式见下载中心。

桌面版会自动避开 Docker 等程序占用的端口。若之前在 `config.env` 中固定了 `PORT`，可以在该行开头加 `#` 恢复自动选择，保留其余设置。

[下载中心与校验方法](https://github.com/James-chenyuhang987/CueArc-Releases) · [主仓库发布记录](https://github.com/James-chenyuhang987/CueArc/releases)

### 从源码运行桌面版

建议使用 Python 3.11+、Node.js 22 或 24 和 npm。先克隆项目，也可以在 GitHub 选择 **Code → Download ZIP**，解压后进入项目根目录。

```bash
git clone https://github.com/James-chenyuhang987/CueArc.git
cd CueArc
```

**macOS** 首次运行时在项目根目录执行以下命令。之后直接双击 [打开 CueArc.command](打开%20CueArc.command) 即可。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
bash "打开 CueArc.command"
```

启动脚本会按需安装前端依赖、构建网页并打开[本机页面](http://127.0.0.1:3000/)。如果 3000 端口被占用，macOS 启动器会改用 3010 至 3019 中的空闲端口，实际地址见终端。保留终端窗口，按 **Control+C** 停止服务。想从桌面启动，可以在 Finder 中给原脚本制作替身并放到桌面。

在 Apple 芯片 Mac 上[安装好 ACE-Step 1.5](docs/DEVELOPMENT.md#本地-ace-step) 后，进入「本地 AI 模式」的生成页会自动加载模型。启动器会优先使用本机已有的 Turbo 模型，缺少 Turbo 时自动回退到 Base。看到「已就绪」即可生成音轨。若有兼容的 5Hz LM，CueArc 会按硬件和本机已有文件选择辅助编曲模型。已运行的服务会继续使用当前型号。

在「创作与指挥 → 文件」先选短乐曲（16 秒）、中乐曲（48 秒）或长乐曲（2 或 3 分钟），再到「构型」安排全曲段落和配器。改时长会按比例移动分界，已有音轨会保留，切回原时长可继续试听。

「构型 → 拍号与换拍」支持 12 种常用拍号和多次换拍。例如选 48 秒，再点「4/4 → 第 10 秒转 3/4」，前 10 秒打四拍，后 38 秒打三拍。点「应用到生成页」后，使用规则作曲可点「生成全部声部」。已完成一部分时，点「补齐剩余」可保留原有音轨。需要稳定速度时，在「高级」选择「固定节拍」并填写 BPM。

在「浏览」点「播放全部」听合奏。分轨生成默认尝试制作[合拍版](docs/USER_GUIDE.md#对比模型原版和合拍版)，用本机乐队音源按同一拍号、速度和段落起伏重奏模型旋律。音色和部分音符会变化，可随时切回「模型原版」。已有项目可直接点「合拍版」，无需再次调用模型。

到「输出」开始指挥。使用右手棒时，挥幅和速度控制力度。使用摄像头时，默认右手打拍，另一只手控制力度。点「双手打拍」，左手跟金色光点，右手跟蓝色光点，两边分别显示「完美」「命中」或「未命中」。一首曲子一局，曲终自动显示得分、最高连击和练习建议。再点「开始指挥」即可从头演奏，重新计分。详见[看懂现场反馈](docs/USER_GUIDE.md#看懂现场反馈)。

<details>
<summary>Windows PowerShell</summary>

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 3000 --no-proxy-headers
```

打开 [http://127.0.0.1:3000/](http://127.0.0.1:3000/)。

</details>

<details>
<summary>Linux 或手动启动</summary>

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 3000 --no-proxy-headers
```

打开 [http://127.0.0.1:3000/](http://127.0.0.1:3000/)。

</details>

## 技术与数据

- **动作识别**　React、TypeScript 和 Vite 构建界面。MediaPipe Hand Landmarker 在浏览器内跟踪双手，CueArc 根据运动轨迹、拍点时机和手所在的区域判断动作。摄像头画面留在本机，不采集麦克风声音。右手指挥棒模式通过 WebHID 读取手柄，按校准后的转角、角速度和回弹识别落点。
- **实时演奏**　Web Audio API 调节已加载音轨的速度和力度。蓝牙耳机听起来慢半拍时，在「设置 → 指挥 → 音画延迟校准」跟拍校准。
- **本地服务**　Python 和 FastAPI 提供网页、项目管理、分轨生成与导出。手柄输入和震动指令由前端在本机处理。
- **音乐生成**　可用内置规则写谱并通过 SoundFont 演奏，也可连接 ACE-Step 或腾讯音乐天琴生成音频。模型生成的音轨可在本机[对比原音和降噪版](docs/USER_GUIDE.md#对比原音和降噪版)。桌面版可[接入 ChatGPT 或 Gemini 订阅](docs/USER_GUIDE.md#使用-chatgpt-或-gemini-订阅)，也可用 TrueMaaS 等 API 服务进行助手问答、编配与写谱。详见[模型配置](docs/DEVELOPMENT.md#音乐与模型)。

源码版将作品保存在 `output/projects/`，将模型密钥保存在本机 `.secrets/`。两者都已加入忽略列表。使用云端模型时，相关提示词或乐谱会发送给所选服务商。

## 文档与许可

[使用指南](docs/USER_GUIDE.md) · [开发、测试与打包](docs/DEVELOPMENT.md) · [符号作曲接口](docs/SYMBOLIC_COMPOSER_API.md) · [竞品分析](docs/CONDUCTING_RESEARCH.zh-CN.md) · [试用问卷](docs/CONDUCTING_SURVEY.zh-CN.md) · [更新日志](CHANGELOG.md)

**Copyright (c) 2026 James Chen** · [MIT License](LICENSE)

沿用代码及依赖的许可见[第三方声明](THIRD_PARTY_NOTICES.md)。音源、录音和乐谱的来源见 [FluidR3_GM](backend/soundfonts/README.md) 和[曲目素材](assets/repertoire/README.md)。
