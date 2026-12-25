const zh = {
  title: "白板", open: "打开白板", loading: "正在打开白板…", saved: "已保存", saving: "正在保存…", unsaved: "未保存",
  failed: "没有保存，会自动重试", retry: "现在重试", readOnly: "你在这个频道只能查看",
  unsupported: "这个社区还不支持保存白板。", offline: "正在连接社区…", noChannel: "从一个频道里打开白板。",
  noAgents: "先把你的 agent 加进这个频道，就能请它看白板", placeholder: "想问什么？可以留空", askOne: (name: string) => `请 ${name} 看`,
  picked: (n: number) => `已选中 ${n} 处`, sent: (name: string) => `已请 ${name} 看`,
  drew: (name: string, n: number) => `${name} 画了 ${n} 处`, show: "看看", someone: "有人", dismiss: "知道了", agent: "请哪个 agent 看",
  ask: (name: string, text: string, n: number) => `@${name} 请看白板${n ? `（我选中了 ${n} 处）` : ""}${text ? `：${text}` : ""}`,
  answer: (name: string, question: string, option: string) => `@${name} 白板上的问题“${question}”，我选：${option}`,
  notSaved: "白板暂时存不了图片、框架和网页嵌入，已去掉", broken: "白板出错了，画的内容已保留。关掉再打开试试。",
  answered: "这个问题刚刚已经有人回答或换掉了",
};
const en: typeof zh = {
  title: "Whiteboard", open: "Open whiteboard", loading: "Opening the whiteboard…", saved: "Saved", saving: "Saving…", unsaved: "Not saved yet",
  failed: "Not saved. Trying again soon", retry: "Try now", readOnly: "You can only view this channel",
  unsupported: "This community can't save whiteboards yet.", offline: "Connecting to the community…", noChannel: "Open the whiteboard from a channel.",
  noAgents: "Add your agent to this channel to ask it to look", placeholder: "Your question (optional)", askOne: (name) => `Ask ${name} to look`,
  picked: (n) => `${n} selected`, sent: (name) => `Asked ${name} to look`,
  drew: (name, n) => `${name} drew ${n} ${n === 1 ? "thing" : "things"}`, show: "Show", someone: "Someone", dismiss: "Dismiss", agent: "Agent to ask",
  ask: (name, text, n) => `@${name} please look at the whiteboard${n ? ` (I selected ${n})` : ""}${text ? `: ${text}` : ""}`,
  answer: (name, question, option) => `@${name} On the whiteboard question "${question}", I choose: ${option}`,
  notSaved: "The whiteboard can't keep images, frames or embeds yet, so it removed that", broken: "The whiteboard hit a problem. Your drawing is kept: close it and open it again.",
  answered: "Someone just answered or replaced this question",
};
export const chinese = /^zh\b/i.test(navigator.language);
export const words = chinese ? zh : en;
