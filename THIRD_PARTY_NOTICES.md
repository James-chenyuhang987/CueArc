# CueArc 第三方声明

CueArc 的项目署名和授权见 [LICENSE](LICENSE)。以下声明适用于对应的代码及素材。

## MaestrWave

CueArc 包含从 [MaestrWave](https://github.com/ChromiteCr/MaestrWave) 沿用或改编的代码。下方保留这些部分的原始许可。

```text
MIT License

Copyright (c) 2026 Diankun Gao, Xingwen Zhao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 音乐与手部识别

- 音源与手势作曲采样来自 Frank Wen 的 FluidR3_GM。见[音源许可](https://github.com/James-chenyuhang987/CueArc/blob/main/backend/soundfonts/FluidR3_GM-LICENSE.txt)。启动包内的副本在 `soundfonts/FluidR3_GM-LICENSE.txt`。
- 录音、乐谱和 MIDI 的来源与说明见[曲目清单](https://github.com/James-chenyuhang987/CueArc/blob/main/assets/repertoire/README.md)。
- 手部追踪使用 [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) 和 `@mediapipe/tasks-vision`。MediaPipe 运行库使用 [Apache License 2.0](licenses/Apache-2.0.txt)。

## 教学视频与动作参考

「实演」在线嵌入 Docuracy 于 2022 年 10 月 8 日拍摄的三段原片，指挥为 Gabriella Teychenné，演奏为卢森堡室内乐团（Orchestre de Chambre de Luxembourg）。[片段 004](https://commons.wikimedia.org/wiki/File:Gabriella_Teychenn%C3%A9_microclip-004.webm)、[片段 006](https://commons.wikimedia.org/wiki/File:Gabriella_Teychenn%C3%A9_microclip-006.webm) 和 [片段 008](https://commons.wikimedia.org/wiki/File:Gabriella_Teychenn%C3%A9_microclip-008.webm) 均采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 许可。CueArc 未修改原片，安装包不包含视频文件。

「讲解」通过 YouTube 播放器嵌入原发布者的视频。手位、拍型和左手提示参考 [Leonard Slatkin 的指挥课程](https://www.leonardslatkin.com/video/)。其他讲解包括 [Schott Music 的圆舞曲合拍](https://www.youtube.com/watch?v=Nkj2wn58g-A)、[Samuel Yawson 的弱起](https://www.youtube.com/watch?v=vE8qqsHwIE4)、[Francisco Navarro Lara 的渐强](https://www.youtube.com/watch?v=bZ6ZYsqV3QY) 和[よしたく先生的速度控制](https://www.youtube.com/watch?v=LekKfGSBWj8)。各视频的权利归原权利人所有。

分步示范另参考《Music in Motion》的[基本拍型](https://pressbooks.pub/musicinmotion/chapter/basic_beat_patterns/)与[预备、进入和收拍](https://pressbooks.pub/musicinmotion/chapter/chapter-3-preps-cues-and-releases/)章节。手型和拍点图由 CueArc 在浏览器中绘制。

## 前端依赖

界面使用 React、Zustand 和 Fontsource 提供的字体。启动包在 `licenses/frontend/` 下附带前端运行依赖提供的许可文件。依赖版本及许可标识见 [npm 锁文件](https://github.com/James-chenyuhang987/CueArc/blob/main/frontend/package-lock.json)。
