拍弧 CueArc 桌面版
网页版 https://james-chenyuhang987.github.io/CueArc/
新版下载 https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest

macOS：打开 DMG，将 CueArc 拖入 Applications，再从「应用程序」打开。
Windows：双击 Setup 安装，完成后从桌面 CueArc 图标或开始菜单打开。
允许摄像头访问，即可在教学和指挥模式里跟练。

作品、音轨、模型配置和偏好保存在用户数据目录。通过应用菜单「文件 →
打开作品与配置目录」查看。安装新版时保留该目录。
macOS: ~/Library/Application Support/CueArc/
Windows: %APPDATA%\CueArc\

从旧 ZIP 版升级前，关闭旧启动器，将旧版 output/、config.env 复制到新
版数据目录。若曾配置语言模型，另将旧包 CueArc/_internal/.secrets/
中的文件复制到新版数据目录的 .secrets/，注意备份并保护密钥。

教学、关卡和规则写谱无需模型密钥。ACE-Step 和手机跨网分享需另外配置。
完整用户指南、更新记录、许可和第三方声明均在安装包的资源目录内。
