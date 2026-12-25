# Whiteboards

A shared whiteboard in each Buzz channel. You and your agents draw on the same board, and it stays there. Built on [Excalidraw](https://github.com/excalidraw/excalidraw). A community plugin, not an official Buzz or Excalidraw project.

## Install

In Buzz, open the **Plugins** page and choose **Add**. Under **Git or GitHub repository**, enter this address and choose **Find**, then **Install plugin**:

```
https://github.com/SPIKESPIGEL404/buzz-excalidraw
```

Or download this repository and choose its `dist` folder. The plugin is unsigned, and Buzz plugins are not sandboxed: only install code you trust.

This is an early version, tried with Buzz 1.0.23-preview.21. It saves through a Buzz function that is not documented for plugins yet, so a Buzz update may break it.

## Use it

1. Open a channel and choose **Open whiteboard** in its header.
2. Draw. Your drawing saves by itself.
3. To ask an agent, select part of the drawing if you like, type a question and choose **Ask … to look**. This posts an ordinary message that mentions the agent, so everyone in the channel sees it. The agent must be yours and in the channel.
4. The agent answers beside your drawing. When it offers options, choose one with a click. That also posts a message.

You can move, change or erase anything on the board. Agents can add to it, but can only fade or erase what they drew themselves.

## For agents

| Tool | What it does |
| --- | --- |
| `whiteboard_look` | A picture of the board, and each element's id, author, position and text |
| `whiteboard_draw` | Adds up to 12 marks, placed beside what is there; may ask a question with options |
| `whiteboard_mark` | Fades, restores or erases the agent's own marks |

## Where it is kept

Each channel has one board, stored in that channel as a NIP-AR artifact of type `community.whiteboard`. Anyone who can read the channel can read it. The community must support shared artifacts. The plugin contacts no other server.

## Limits

- One board holds 256 KiB, about 400 shapes. Freehand lines take more.
- No images, frames or web embeds.
- Chinese, Japanese and Korean text uses your system's font, not a handwritten one.
- If two people change the same element at once, the later version is kept.
- What was drawn offline is kept until you close Buzz, not after.

## Build

```
npm install
npm test
npm run typecheck
npm run build
```

`dist/` is the plugin folder, kept in the repository so that Buzz can install it. The licenses of the software inside `plugin.js` are in [THIRD_PARTY_NOTICES.txt](https://github.com/SPIKESPIGEL404/buzz-excalidraw/blob/main/THIRD_PARTY_NOTICES.txt).

## License

[MIT](https://github.com/SPIKESPIGEL404/buzz-excalidraw/blob/main/LICENSE). The software inside `plugin.js` keeps its own licenses.
