拍弧 CueArc
网页版 https://james-chenyuhang987.github.io/CueArc/
新版下载 https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest
Copyright (c) 2026 James Chen

项目许可见 LICENSE。第三方声明见 THIRD_PARTY_NOTICES.md。
更新记录见 CHANGELOG.md。

1. 完整解压下载的启动包，保留目录结构。
2. macOS 双击 Start-CueArc.command，Windows 双击 Start-CueArc.bat。
3. 等浏览器自动打开，运行期间保留后端窗口。
   默认地址为 http://127.0.0.1:3000/。macOS 遇到占用时会自动切换端口。
   如需停止，在后端窗口中按 Control+C。

第一次体验

打开「指挥体验 → 手势作曲」，先看二拍示范，再点「开始关卡」并允许使用
摄像头。听完预备拍，用右手跟随光点挥拍。使用蓝牙耳机时，
建议先到「设置 → 指挥」做音画延迟校准。

想先制作一首乐曲，再亲手指挥，可点首页或「指挥体验」里的金色
「创作与指挥」按钮。点「连播五步」看演示，或从「新建项目」开始。

内置曲目、教学、关卡和规则写谱无需模型密钥。分轨生成可使用 ACE-Step
或在 config.env 中配置腾讯音乐天琴。已安装 ACE-Step 1.5 的 Apple
芯片 Mac 可在进入生成页时自动加载模型。其他系统请先启动音乐服务。
看到「已就绪」后再生成。「生成演示音频」使用合成音色。请勿分享含密钥的配置文件。

在「设置 → 指挥」选择「手机指挥」后，可以在「输出」页开启手机分享。
局域网分享需要本地证书，跨网络分享需要 cloudflared。具体配置见开发文档。

项目和音轨保存在 output/。端口占用时可在 config.env 中设置 PORT 并重启。
用户指南与配置说明见 https://github.com/James-chenyuhang987/CueArc
