import styles from "./AboutConductingPage.module.css";

const questions = [
  {
    question: "乐手大多在看谱，为什么交响乐团还需要指挥？",
    answer: "乐手读谱时会用余光看指挥，也会在起奏、变速和收尾前抬眼确认。比如几个声部长时间休止后要一起进来，指挥会提前给出预备动作，让大家知道下一拍何时落下。平稳的段落里，乐手更多靠彼此听辨来合奏。排练时，指挥还会和乐团一起确定哪里要放慢、哪个声部的旋律要突出，让大家带着同样的理解上台。",
  },
  {
    question: "指挥的两只手各在做什么？",
    answer: "常见的分工是右手给出拍点和速度，左手提示某个声部进入、渐强或收音。比如右手继续打拍，左手可在圆号进入前抬起，配合目光给圆号手一个预备信号。指挥也会用两手一起做预备或收束，分工会随乐句改变。",
  },
  {
    question: "指挥在排练时主要听什么？",
    answer: "指挥会对照总谱听各声部能否合在一起，包括起奏是否整齐、音量是否盖过旋律、乐句是否在同一处收住。比如木管接过旋律时，指挥可能请弦乐把伴奏放轻，再从交接前几小节重来，听旋律能否自然地传到下一个声部。",
  },
  {
    question: "指挥棒有什么用？一定要拿吗？",
    answer: "棒尖把手腕的小动作延伸出去，坐得较远的乐手也更容易看清拍点和方向。徒手指挥时，手掌和手指也能传达很细的提示，例如提醒合唱团一起吸气、咬字或收声。是否用棒取决于乐团、曲目和指挥的习惯。",
  },
  {
    question: "所有乐团都需要一位专职指挥吗？",
    answer: "弦乐四重奏等小型室内乐组合，常靠眼神、呼吸和弓子的动作互相提示。也有由首席或乐手共同带领的乐团。编制越大、声部越多、速度变化越复杂，由一位指挥提供全团都看得见的信号，通常越有帮助。",
  },
];

export function AboutConductingPage() {
  return (
    <div className={styles.page}>
      <h1 className="display-1">关于指挥</h1>
      <div className={styles.questions}>
        {questions.map(({ question, answer }, index) => (
          <details className={styles.question} key={question} open={index === 0}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
