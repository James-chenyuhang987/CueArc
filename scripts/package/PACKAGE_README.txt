拍弧 CueArc
Copyright (c) 2026 James Chen

项目许可见 LICENSE。第三方声明见 THIRD_PARTY_NOTICES.md。
更新记录见 CHANGELOG.md。

1. 完整解压下载的启动包，保留目录结构。
2. macOS 双击 Start-CueArc.command，Windows 双击 Start-CueArc.bat。
3. 等浏览器自动打开，运行期间保留后端窗口。
   默认地址为 http://127.0.0.1:3000/。macOS 遇到占用时会自动切换端口。
   如需停止，在后端窗口中按 Control+C。

第一次体验

打开「指挥体验 → 手势作曲 → 引导模式」，按住第 1 拍，沿 1 → 2 → 1
画一圈后松开。也可以开启摄像头，在空中打出相同的拍型。使用蓝牙耳机时，
建议先到「设置 → 指挥」做音画延迟校准。

内置曲目、教学、关卡和规则写谱无需模型密钥。要生成音频分轨，可另行
启动 ACE-Step 或在解压后的 config.env 中配置腾讯音乐天琴。ACE-Step
未就绪时，默认允许程序化合成作为演示音频。请勿分享含密钥的配置文件。

在「设置 → 指挥」选择「手机指挥」后，可以在「输出」页开启手机分享。
局域网分享需要本地证书，跨网络分享需要 cloudflared。具体配置见开发文档。

项目和音轨保存在 output/。端口占用时可在 config.env 中设置 PORT 并重启。
用户指南与配置说明见 https://github.com/James-chenyuhang987/CueArc
