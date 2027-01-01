import type { ConductMode } from "./conductMode";
import { batonLesson } from "./baton/curriculum";
import { findLesson, LESSONS } from "./teaching/curriculum";
import { ADVANCED_LESSONS } from "./teaching/advanced";

/** 内置问答只检索随应用发布的课程和操作说明。 */
export function answerFromGuide(question: string, lessonId: string | null, web: boolean, mode: ConductMode = "camera") {
  const q = question.replace(/\s/g, "").replace(/／/g, "/");
  const stick = mode === "baton";
  const current = lessonId ? findLesson(lessonId) : null;
  const lesson = current && stick ? batonLesson(current) : current;
  if (/每一拍朝|每拍方向/.test(q) && lesson) return [lesson.title, ...lesson.points].join("\n");
  if (/出错|误区|难点/.test(q) && lesson) return [lesson.goal, ...lesson.pitfalls].join("\n");
  if (/先注意|先练|注意什么/.test(q) && lesson) return [lesson.goal, lesson.points[0], lesson.standard].join("\n");
  if (/订阅|GPT|Gemini|语言模型|Codex|Antigravity/i.test(q)) return web
    ? "订阅接入需要桌面版。在「设置 → 模型与权重 → 语言模型」选择 ChatGPT 订阅或 Gemini 订阅。"
    : "在「设置 → 模型与权重 → 语言模型」选择 ChatGPT 订阅或 Gemini 订阅。分别使用 Codex CLI 和 Antigravity CLI 登录，再点「测试并启用」。模型名可留空。写谱时请在「作曲与音源」选择「语言模型写谱」。";
  if (stick && /录像|录制|录影|录屏|回看|回放/.test(q))
    return "指挥棒模式不开摄像头。完整演奏后进入「逐拍复盘」，查看每一拍的时间偏差、转角和峰值速度。";
  if (/录像|录制|录影|录屏|回看|回放/.test(q))
    return "课程跟练和指挥关卡默认录像，结束后点「回看录像」。对镜时切到「动作练习」，点「本地录像」，最长录 2 分钟。只录画面和应用伴奏，不录麦克风。最近一段暂存在当前页面，刷新或关闭后清除。";
  if (/延迟|音画|晚了/.test(q)) return "打开「设置 → 指挥 → 音画延迟校准」，按听到的声音打拍。换耳机后可以重新校准。";
  if (/手机|扫码/.test(q)) return "当前提供「左右手模式」和「右手指挥棒模式」。前者用摄像头，后者在设置中连接蓝牙右手柄。";
  if (stick && /已连接|没反应|无响应|诊断|连不上|不支持/.test(q))
    return "已连接表示手柄已打开。若没有体感数据，检查 Switch 模式，关闭其他占用手柄的游戏，再重连。展开「手柄信号诊断」核对输入报告、帧率和转腕时的角速度峰值。";
  if (stick && /摄像头|相机/.test(q))
    return "右手指挥棒模式无需摄像头。需要摄像头跟踪双手时，请在设置中切回左右手模式。";
  if (stick && /评分|分数|成绩|扣分|判定/.test(q))
    return "点「评分依据」看本轮各项权重。下挥转折要对准音乐，保持拍距，按提示控制转向和强弱。漏拍计零，多挥会折减总分。完整演奏后可逐拍复盘。";
  if (/震动|振动/.test(q)) return "在「设置 → 指挥方式」连接右手柄，打开「震动反馈」并测试震动。命中会有短震，首拍更强。手柄固件可能不支持电脑端震动。";
  if (/陀螺仪|体感|校准|漏拍/.test(q) && (stick || /手柄|指挥棒|陀螺仪|体感/.test(q)))
    return "连接后静握 1 秒，向下点一次，回中停稳，再向右扫。试挥四次检查计数。若已连接却没有六轴数据，请切换到 Switch 体感模式再重连。";
  if (/配对|手柄|蓝牙|指挥棒.*(连接|使用|设置)|连.*指挥棒/.test(q) || stick && /设备|权限|识别/.test(q))
    return "先在系统蓝牙中配对右手柄。在电脑 Chrome、Edge 或 CueArc 桌面应用打开「设置 → 指挥方式」，选「右手指挥棒模式」，点「连接蓝牙手柄」，选右手柄（R）并按提示校准。";
  if (/校准/.test(q)) return "在「设置 → 指挥」中进行音画延迟校准。";
  if (/保存|删除|下载|导出|找回|已有项目|MIDI/i.test(q)) return web
    ? "作品保存在当前浏览器，点「指挥体验」可重新打开。在「生成」下载音轨或导出 MIDI。清除网站数据会删除作品。"
    : "作品保存在本机。打开「指挥体验 → 文件」，在「已有项目」里点曲名继续制作，点「导出」备份项目和音轨。标准模式写谱后还可在「生成」页导出 MIDI。";
  if (/摄像头|设备|相机|权限|识别/.test(q))
    return "用带摄像头的电脑，允许 CueArc 使用摄像头。让双手留在画面里，手腕放在胸前。点「开始指挥」，跟着光点落手再回弹。";
  if (/分段|段落|构型|配器/.test(q) || /换拍|变拍/.test(q) && !lesson?.study)
    return "在「构型」里选模板，拖动段落分界，点柱形调整强弱。需要换拍时，在「拍号与换拍」里设定时间。点「应用到生成页」，再到「生成」制作音轨。";
  if (/创作|制作|作曲|自己的|生成|音轨|新建/.test(q))
    return "点金色「创作与指挥」，选「新建项目」。设置时长，创建后选拍号和配器模板并应用。生成各声部后，点「去试听」→「去指挥」。";
  if (stick && /第一次|入门|从哪|新手/.test(q))
    return "从「指挥教学 → 四拍 · 落棒与回弹」开始，播放示范或拖动进度条分解动作。连接右手柄并校准后点「开始跟练」。";
  if (/第一次|入门|从哪|新手/.test(q))
    return "打开「指挥教学 → 课程」，从第一课「四拍」开始。先看整体示范，再点「分步教学」，最后打开摄像头跟练。";
  const topics: [RegExp, string][] = [
    [/渐强|渐弱|力度/, "left-dynamics"], [/收拍|收束/, "left-release"], [/左手|提示进入/, "left-hand"],
    [/6\/8.*3\/4|3\/4.*6\/8/, "advanced-regroup"], [/6\/8/, "advanced-compound"],
    [/5\/8/, "advanced-five"], [/7\/8/, "advanced-seven"],
    [/四拍|4\/4/, "patterns"], [/三拍|3\/4/, "three-beat"], [/二拍|两拍|2\/4/, "two-beat"],
    [/^(?:一拍|1\/4)|一拍子/, "one-beat"],
  ];
  const topic = topics.find(([pattern]) => pattern.test(q));
  if (stick && /左手|双手/.test(q)) return "右手指挥棒模式只用右手。需要双手识别时请到设置中选择左右手模式。";
  if (!topic && /双手/.test(q)) return "通常右手稳拍，左手控制强弱。想两手一起打拍，打开「双手打拍」，左手跟金色光点，右手跟蓝色光点，分别计分。";
  const target = topic ? findLesson(topic[1])
    : [...LESSONS, ...ADVANCED_LESSONS].find(l => q.includes(l.title.split(" · ")[0])) ?? lesson;
  if (target) {
    const content = stick ? batonLesson(target) : target;
    return [content.title, content.goal, ...content.points.slice(0, 2)].join("\n");
  }
  if (stick) return "可以问「指挥棒怎么连接」「四拍怎么打」「怎样挥棒渐强」。";
  return "内置问答按课程和使用指南回答。可以问「三拍怎么打」「左手怎样渐强」或「怎么制作自己的乐曲」。";
}
