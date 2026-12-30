import { useEffect, useRef, useState } from "react";
import { staticSite } from "../../lib/site";
import { useAppStore } from "../../state/store";
import { Markdown } from "./Markdown";
import styles from "./AgentChat.module.css";

/**
 * 对话本体：消息列表 + 输入框 + 建议问题。
 *
 * 只管展示与输入，**对话状态在 store 里**（`agentMessages` / `askAgent`）。
 * 这样右侧侧栏和课程页里内嵌的这一块是同一段对话 —— 各存一份的话，用户会想不起来
 * 刚才那句是在哪儿问的，「清空」也只会清掉一半。
 */

interface Props {
  /** 空对话时显示的建议问题。课程页会传和本课有关的。 */
  suggestions: string[];
  /** 消息区最大高度。侧栏是撑满剩余空间，内嵌那块要限高免得把页面顶飞。 */
  maxHeight?: number;
}

export function AgentChat({ suggestions, maxHeight }: Props) {
  const messages = useAppStore((s) => s.agentMessages);
  const busy = useAppStore((s) => s.agentBusy);
  const error = useAppStore((s) => s.agentError);
  const askAgent = useAppStore((s) => s.askAgent);
  const openSettings = useAppStore((s) => s.openSettings);

  const [input, setInput] = useState("");
  const local = useAppStore((s) => s.agentModelRevision === null);
  const provider = useAppStore((s) => s.agentProvider);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const send = async (suggestion?: string) => {
    const q = (suggestion ?? input).trim();
    if (!q || busy) return;
    if (!suggestion) setInput("");
    // 建议按钮发送后会移除，把键盘焦点留在对话中。
    inputRef.current?.focus({ preventScroll: true });
    const ok = await askAgent(q);
    // 发送失败时保留已经在写的下一条问题。
    if (!ok) setInput(current => current || q);
  };

  return (
    <div className={styles.wrap}>
      <div
        className={styles.list}
        ref={listRef}
        style={maxHeight ? { maxHeight, flex: "0 1 auto" } : undefined}
      >
        {messages.length === 0 && (
          <div className={styles.empty}>
            <div className={styles.suggestions}>
              {suggestions.map((s) => (
                <button key={s} type="button" className={styles.suggestion} onClick={() => void send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) =>
          m.role === "user" ? (
            // 用户自己打的字原样显示（.user 上有 pre-wrap），不当 Markdown 解析
            <div key={i} className={styles.user}>
              {m.content}
            </div>
          ) : (
            <div key={i} className={styles.assistant}>
              <Markdown text={m.content} />
            </div>
          ),
        )}

        {busy && <div className={styles.thinking}>正在回复…</div>}
        {error && <div className={styles.error}>{error}</div>}
      </div>

      <div className={styles.composer}>
        {!staticSite && <div className={styles.notice}>
          <span>{local ? "内置课程问答 · 本机回答" : provider === "chatgpt" ? "ChatGPT 订阅"
            : provider === "gemini" ? "Gemini 订阅" : "语言模型回答"}</span>
          <button type="button" className={styles.textBtn} onClick={() => {
            useAppStore.getState().setAgentOpen(false);
            openSettings("language");
          }}>{local ? "配置语言模型" : "切换模型"}</button>
        </div>}
        <textarea
          ref={inputRef}
          rows={2}
          value={input}
          aria-label="给指挥助手提问"
          placeholder={local ? "问拍型、手势或创作步骤" : "输入问题（Enter 发送，Shift+Enter 换行）"}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="button"
          className={styles.send}
          disabled={busy || !input.trim()}
          onClick={() => void send()}
        >
          发送
        </button>
      </div>
    </div>
  );
}
