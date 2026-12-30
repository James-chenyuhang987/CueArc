import { findLesson, LESSONS } from "./teaching/curriculum";
import { ADVANCED_LESSONS } from "./teaching/advanced";

/** 内置问答只检索随应用发布的课程和操作说明。 */
export function answerFromGuide(question: string, lessonId: string | null, web: boolean) {
  const q = question.replace(/\s/g, "").replace(/／/g, "/");
  const lesson = lessonId ? findLesson(lessonId) : null;
  if (/每一拍朝|每拍方向/.test(q) && lesson) return [lesson.title, ...lesson.points].join("\n");
  if (/出错|误区|难点/.test(q) && lesson) return [lesson.goal, ...lesson.pitfalls].join("\n");
  if (/先注意|先练|注意什么/.test(q) && lesson) return [lesson.goal, lesson.points[0], lesson.standard].join("\n");
  if (/订阅|GPT|Gemini|语言模型|Codex|Antigravity/i.test(q)) return web
    ? "订阅接入需要桌面版。在「设置 → 模型与权重 → 语言模型」选择 ChatGPT 订阅或 Gemini 订阅。"
    : "在「设置 → 模型与权重 → 语言模型」选择 ChatGPT 订阅或 Gemini 订阅。分别使用 Codex CLI 和 Antigravity CLI 登录，再点「测试并启用」。模型名可留空。写谱时请在「作曲与音源」选择「语言模型写谱」。";
  if (/录像|录制|录影|录屏|回看|回放/.test(q))
    return "课程跟练和指挥关卡默认录像，结束后点「回看录像」。对镜时切到「动作练习」，点「本地录像」，最长录 2 分钟。只录画面和应用伴奏，不录麦克风。最近一段暂存在当前页面，刷新或关闭后清除。";
  if (/延迟|校准|晚了|蓝牙/.test(q)) return "打开「设置 → 指挥 → 音画延迟校准」，按听到的声音打拍。换耳机后可以重新校准。";
  if (/手机|配对|扫码/.test(q)) return web
    ? "手机配对需要桌面版。网页版可直接使用摄像头指挥。"
    : "在「设置 → 指挥方式」选「手机指挥」，到作品的「输出」页开启分享。用手机扫码，点「开始指挥」并允许使用动作传感器，再在电脑上开始指挥。";
  if (/保存|删除|下载|导出|找回|已有项目|MIDI/i.test(q)) return web
    ? "作品保存在当前浏览器，点「指挥体验」可重新打开。在「生成」下载音轨或导出 MIDI。清除网站数据会删除作品。"
    : "作品保存在本机。打开「指挥体验 → 文件」，在「已有项目」里点曲名继续制作，点「导出」备份项目和音轨。标准模式写谱后还可在「生成」页导出 MIDI。";
  if (/摄像头|设备|相机|权限|识别/.test(q))
    return "用带摄像头的电脑，允许 CueArc 使用摄像头。让双手留在画面里，手腕放在胸前。点「开始指挥」，跟着光点落手再回弹。";
  if (/分段|段落|构型|配器/.test(q) || /换拍|变拍/.test(q) && !lesson?.study)
    return "在「构型」里选模板，拖动段落分界，点柱形调整强弱。需要换拍时，在「拍号与换拍」里设定时间。点「应用到生成页」，再到「生成」制作音轨。";
  if (/创作|制作|作曲|自己的|生成|音轨|新建/.test(q))
    return "点金色「创作与指挥」，选「新建项目」。设置时长，创建后选拍号和配器模板并应用。生成各声部后，点「去试听」→「去指挥」。";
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
  if (!topic && /双手/.test(q)) return "通常右手稳拍，左手控制强弱。想两手一起打拍，打开「双手打拍」，左手跟金色光点，右手跟蓝色光点，分别计分。";
  const target = topic ? findLesson(topic[1])
    : [...LESSONS, ...ADVANCED_LESSONS].find(l => q.includes(l.title.split(" · ")[0])) ?? lesson;
  if (target) return [target.title, target.goal, ...target.points.slice(0, 2)].join("\n");
  return "内置问答按课程和使用指南回答。可以问「三拍怎么打」「左手怎样渐强」或「怎么制作自己的乐曲」。";
}
