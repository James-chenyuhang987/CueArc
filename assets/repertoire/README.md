# 曲目素材

## 现场指挥 · 法雅《古巴舞曲》

曼努埃尔·德·法雅（Manuel de Falla）《四首西班牙小品》第二首 *Cubana*。依据 [IMSLP 钢琴谱印刷页 8–9](https://s9.imslp.org/files/imglnks/usimg/3/3f/IMSLP01205-Falla_Pieces_espagnoles.pdf#page=7) 确定选段和拍号。该文件的 PDF 第 7 页以 *Moderato* 开始，[PDF 第 8 页](https://s9.imslp.org/files/imglnks/usimg/3/3f/IMSLP01205-Falla_Pieces_espagnoles.pdf#page=8) 第三行第 4 小节标为 *a Tempo*。选取开头第 1–26 小节，保留第 26 小节的下行收束，在第 27 小节新乐句前结束。

- 开头上谱表为 3/4，下谱表同时为 6/8。右手指挥跟随上谱表，低音保留交错节奏。第 4–6、8、10、12、15、19–21、23 小节挥两大拍，其余小节挥三拍。6/8 附点四分音符每分钟 60 拍，3/4 四分音符每分钟 90 拍，八分音符始终为 1/3 秒。教学版用力度和收音表现 *Poco rit.* 的句尾呼吸，保持每小节 2 秒。全段 52 秒，另有 2 秒画面预备。
- 第 4 小节提示左手准备。第 5–6 小节的两道渐强连为四个大拍，从弱奏逐渐抬掌、展开，到第 7 小节进入中强。左手全程控制音量，仅在起奏后第 8 至 12 秒计分。右手有效落拍带出拨弦与轻打击乐的重音。

### 配器和采样

[多轨 MIDI](../../frontend/public/assets/cubana/cubana.mid) 与 [12 条 48 kHz / 16 位 FLAC 分轨](../../frontend/public/assets/cubana/)依据 Charles Anthony Johnson 的 [2025 年管弦乐编配](https://imslp.org/wiki/Special:ImagefromIndex/989527) 第 16–19 页、第 156–181 小节制作。原编配按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可发布。CueArc 缩减了乐队编制，调整部分和弦、加倍、奏法和力度，沿用教学版固定速度。署名与改编说明见[配器与授权](../../frontend/public/assets/cubana/credits.txt)，也写入 MIDI 文本事件和每条 FLAC 的注释。

- 开头由大管、竖琴和中提琴奏出三连音，单簧管应答。第 4–7 与 19–22 小节由双簧管和小提琴接唱，弱音圆号托住内声。第 8、12、23 小节突出长笛，第 10、15 小节转给弦乐。第 26 小节由单簧管、中提琴和竖琴收束。大提琴和低音提琴拨弦，铃鼓在三拍中轻击、两拍中滚奏，定音鼓衬托低音。右手落拍影响大提琴拨弦和铃鼓。
- [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) 的 WAV 采样由 Sam Gossner、Simon Dalzell 录制，Elan Hickler / Soundemote 剪辑，按 [CC0 1.0](https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE) 提供。采样仅供离线渲染。项目内置成品分轨，播放无需另装音源。此曲不再使用 FluidR3 GM。
- 参考 [Alicia de Larrocha 钢琴演奏的公开试听](https://music.apple.com/us/album/cuatro-piezas-espa%C3%B1olas-2-cubana/1414198062?i=1414198696) 中的强弱起伏，以音长、力度及收音表现句尾呼吸。没有使用演奏录音作为音轨或采样。各指挥拍上的起音按采样点定位，拍间音符有约 −3 至 +6 毫秒的细微错落。木管和弦乐有短暂重叠，竖琴和拨弦保留自然衰减。早期反射按声部远近调整，舞台按座位分配声像。
- 舞台、评分与换拍共用[曲目数据](../../frontend/src/lib/cubana.json)。[制谱脚本](../../scripts/render_cubana.py)与[采样渲染器](../../scripts/cubana_samples.py)使用上述版本的 WAV 目录。重制时将下方路径替换为包含 `Strings`、`Woodwinds`、`Brass`、`Percussion` 的音源根目录，在项目根目录运行以下命令。

```sh
uv run --no-project --with scipy --with soundfile python -m scripts.render_cubana /path/to/VSCO-2-CE
```

仅检查现有素材时无需音源。在项目根目录运行下列命令，核对 MIDI 音符起点、音高、力度、拍号变化以及各分轨的规格、首音同步、合奏峰值和四拍渐强。

```sh
uv run --no-project --with scipy --with soundfile python -m scripts.render_cubana --check
```

## 管乐团曲目 ·《华盛顿邮报进行曲》

约翰·菲利普·苏萨（John Philip Sousa）作于 1889 年。曲子是 6/8 拍，每小节挥两拍。可以一边听录音，一边看第 4 页开始的指挥总谱。[试听 MP3，2 分 38 秒](sousa-washington-post.mp3) · [总谱 PDF，19 页](sousa-washington-post-score.pdf)

**建议的第一段练习**从第 88–97 小节开始。高、低声部在这里交替回应，适合把对应声部排在舞台两侧，练习转向与提示进入。后续可按总谱分别制作声部音轨，现有 MP3 用作合奏参照。

录音由 Jason K. Fettig 指挥美国海军陆战队管乐团演奏，收录于 2017 年《苏萨进行曲全集》第三卷第 38 首。录音文件标注为美国联邦政府公务作品，在美国属于公有领域。[乐团曲目页](https://www.marineband.marines.mil/Audio-Resources/The-Complete-Marches-of-John-Philip-Sousa/The-Washington-Post-March/) · [录音来源及权利说明](https://commons.wikimedia.org/wiki/File:Sousa%27s_%22The_Washington_Post%22_-_United_States_Marine_Band_%282017%29.mp3)

本地总谱取自 IMSLP 收录的同团版本。该版在谱面注明公有领域，包含演奏说明及第 1–137 小节总谱。乐团官网另提供各乐器分谱。[总谱来源](https://s9.imslp.org/files/imglnks/usimg/e/e4/IMSLP481188-PMLP35911-38_WashingtonPost.pdf) · [乐团对本版乐谱的公有领域声明](https://www.marineband.marines.mil/Portals/175/Docs/Sousa%20Marches_Public%20Domain%20letter_2026.pdf)

## MIDI 参考曲目

CueArc 通过 [MIDI 读取器](../../backend/midi_in.py) 和[曲目清单](../../backend/repertoire.py) 加载下列选段。贝多芬第七交响曲第二乐章用于考试，《埃格蒙特》序曲的尾声可在「文件」页打开并生成声部。各轨的乐器和选段范围已在清单中指定。

### 为什么 MIDI 从 Mutopia 来

**曲子是公有领域，不等于那个 MIDI 文件是。** MIDI 序列本身是一份有版权的演绎，
网上多数古典 MIDI 站（kunstderfuge、midiworld 那一类）没有给出明确授权，
放进一个 MIT 仓库是隐患。[Mutopia Project](https://www.mutopiaproject.org/)
用 LilyPond 排版公有领域乐谱并附带生成的 MIDI，**每个文件单独标注许可**。

这里两份都取 **Public Domain（CC0，无保留权利）**那一档，不取 CC BY-SA 的条目 ——
BY-SA 是传染性的，那个文件进了仓库就得一直挂着 BY-SA 并署名，不能被 MIT 吸收。
（因此排除了 Mutopia 上的德沃夏克第九《自新大陆》，它是 CC BY-SA 3.0。）

## 曲目

### `beethoven-symphony7-mvt2.mid` —— 考试

贝多芬 第七交响曲 Op.92 第二乐章（Allegretto）

| | |
|---|---|
| 来源 | https://www.mutopiaproject.org/ftp/BeethovenLv/O92/Symphony7_2/Symphony7_2.mid |
| 许可 | Public Domain（CC0） |
| 排版 | Stelios Samelis，LilyPond 2.6.3，2005-08-21 |
| sha256 | `7cf810b4625b9a272d3a0a9153d8beb5750fa3ee64122dc9f27b7661e997b903` |
| 大小 | 60,426 字节 |
| 实测 | SMF 格式 1，13 轨，**拍号只有 2/4，速度事件只有一个值 76 BPM** |

选它的理由是**全曲一个速度、一个拍号**：`score.py` 与 `midi_out` 目前只支持全曲
一个速度（三级考试的渐慢就是因此砍掉的），选一首本来就不变速的，这个限制根本
碰不到。加上那个 ♩♪♪♩♩ 的节奏细胞几乎不间断地重复整个乐章，拍子清楚到不可能听错 ——
考试该考「你能不能跟住」，而不是「你能不能听出这是几拍」。

**注意：这份 MIDI 没有力度信息，所有音符 velocity 都是 127。** LilyPond 未写
`\dynamics` 时的默认导出就是这样。所以它适合做**不考力度**的考卷（和现有一级
「进行曲」同类，那一首也是刻意「力度全程不变」），配器上一层层叠加带来的强弱
仍在，但那要从织体密度推，不是从 velocity 读。要考力度得另找或自己补。

### `beethoven-egmont-overture.mid` —— 指挥体验

贝多芬《埃格蒙特》序曲 Op.84

| | |
|---|---|
| 来源 | https://www.mutopiaproject.org/ftp/BeethovenLv/O84/Egmont/Egmont.mid |
| 许可 | Public Domain（CC0） |
| sha256 | `f189d4dfbd6058a144555393bfd3f116e751310ffb5134a5b98193ba92ba548e` |
| 大小 | 111,434 字节 |
| 实测 | SMF 格式 1，14 个乐器轨 + 控制轨，约 14 分钟，**85 种 velocity（12–127）**，拍号 3/2 → 3/4 → 4/4，速度 84 / 152 / 168 |

体验模式不打分，所以序曲里的速度与拍号变化在这里不是麻烦而是戏剧性。选它是因为
在全部公有领域候选里它**力度信息最丰富**（85 种 velocity，而多数 Mutopia 文件是
单一值），四族齐全，且是音乐会常备曲目、听得出来。

同样测过但没选的公有领域候选：《科里奥兰》序曲 Op.62（**单一 4/4、单一速度 150、
75 种 velocity**，技术上最干净，若以后想给体验模式也打分，它是首选）、贝多芬第五
第一乐章（velocity 单一值，且开头延长号对拍点驱动不友好）、莫扎特第 25 第一乐章
（velocity 单一值，无铜管打击）、《小夜曲》（纯弦乐，凑不齐四族）。

## 两个已知问题

1. **铜管的 GM 音色映射是错的。** 两份文件里圆号与小号声部都写成 GM 69（英国管）——
   LilyPond 没设 `midiInstrument` 时的默认值。按乐器映射到项目的十三件编制时不能
   照抄 GM 程序号，要按**总谱顺序**认：长笛、双簧管、单簧管、大管、圆号、小号、
   定音鼓、小提琴 I/II、中提琴、大提琴、低音提琴。
2. **轨道名是 `one:` `two:` 这样的序号**，不是乐器名，同样只能按总谱顺序认。

## 查证过但不要用的

- Mutopia 的「Ein Sommernachtstraum No. 5」**不是婚礼进行曲**（婚礼进行曲是
  Op.61 里的第 9 首）。这一条是间奏曲，6/8、2 分半。别照标题选。
- Mutopia 的《魔笛》序曲 `MFO-Score.mid` 只有 48 秒、4KB，是片段不是全曲；
  完整的分成 `adagioI/allegroI/...` 几个文件。
