import { usePluginEnabled } from "../../lib/plugins";
import styles from "./ConductingVideo.module.css";

const slatkin = "https://www.leonardslatkin.com/video/";
const artsUnit = "https://sites.google.com/education.nsw.gov.au/tau-ct-craft-conducting-basics/video-3-the-conducting-mechanics";
const alsop = "https://www.classicfm.com/artists/marin-alsop/guides/masterclass-beating-time/";

const mechanics = { label: "Stephen Williams · 指挥教学与管乐团实演", href: artsUnit };
const videos: Record<string, { label: string; href: string }[]> = {
  posture: [{ label: "Leonard Slatkin · 持棒和手位", href: "https://player.vimeo.com/video/187207764" }],
  patterns: [
    { label: "Leonard Slatkin · 四拍", href: "https://player.vimeo.com/video/191159976" },
    { label: "Leonard Slatkin · 二拍和三拍", href: "https://player.vimeo.com/video/195501810" },
  ],
  "one-beat": [{ label: "Marin Alsop · 一小节打一拍", href: alsop }],
  "left-hand": [{ label: "Leonard Slatkin · 左手的用法", href: "https://player.vimeo.com/video/199517708" }],
};

export function ConductingVideo({ lessonId }: { lessonId?: string }) {
  const enabled = usePluginEnabled("conducting-videos");
  if (!enabled) return null;

  const items = lessonId
    ? videos[lessonId] ?? [mechanics]
    : [mechanics, { label: "Leonard Slatkin · 指挥入门系列", href: slatkin }];

  return (
    <section className={lessonId ? `${styles.video} ${styles.inLesson}` : styles.video} aria-label="真实指挥视频">
      <h2>真实指挥视频</h2>
      <ul>
        {items.map(({ label, href }) => (
          <li key={href}><a href={href} target="_blank" rel="noreferrer">{label} ↗</a></li>
        ))}
      </ul>
    </section>
  );
}
