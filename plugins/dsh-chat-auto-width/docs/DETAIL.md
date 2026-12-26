# 聊天区自动最大宽度：设计与验证

## 目标

旧 `dsh-wide-chat` 用一条全局 CSS 把 `--dsh-chat-content-width` 覆写成 `calc(100% - 32px) !important`。当前 DSH 的宽度轴已经改为：

- `--dsh-chat-content-width-resolved` 是唯一的宽度真源；
- `--dsh-chat-content-width` 只是它的别名；
- 输入框最大宽度、拖拽把手、轮次导航条、会话面板 end reserve 都从 resolved 宽度派生。

因此旧插件覆写别名后，resolved 宽度仍按默认的 `clamp(680px, column × 0.64, 880px)` 计算，造成两套宽度互相错配。新插件直接设置 resolved 宽度，并且只在主会话上生效。

## 宽度公式

```css
[data-conversation-content][data-conversation-variant='main'] {
  --dsh-chat-content-width-resolved: max(
    640px,
    min(
      calc(var(--dsh-conversation-column-width, 0px) - 96px),
      calc(var(--dsh-conversation-viewport-width, 0px) - 96px - var(--dsh-chat-end-reserve, 0px))
    )
  ) !important;
}
```

- `column - 96px`：中心栏减去左右各 48px。
- `viewport - 96px - reserve`：滚动视口减去左右各 48px，并让出会话面板的 348px 预留量。
- 取 min 后与 640px 取 max：640px 是宿主手动宽度偏好的下限（`CONTENT_MIN`），不是默认自适应的 680px 下限；采用更低的 640px 是为了在较窄窗口里仍能满足会话面板的停靠探测。
- 窗口缩放、左栏开合由宿主写入的 `--dsh-conversation-column-width` 与 `--dsh-conversation-viewport-width` 自动驱动；不需要 ResizeObserver。
- 会话面板停靠时，宿主给 Conversation body 设置 `--dsh-chat-end-reserve: 348px`。此时 `--dsh-chat-end-reserve-max` 和 `--dsh-chat-end-inset` 由宿主自己的公式推导，最终滚动条与内容之间恰好留出面板空间。

## 轮次导航条

DSH 0.3 的 `TurnNavigator.module.css` 把轮次导航条放在正文左侧的独立槽中：

```css
.slot {
  width: max(0px, calc((100% - var(--dsh-chat-content-width, 100%)) / 2));
  container-type: inline-size;
}

@container (width < 48px) { .frame { display: none; } }
@container (width < 74px) {
  .frame:is([data-conversation-variant='main'] *) { display: none; }
}
```

槽宽是单侧沟槽 `(可用列宽 - 正文宽度) / 2`。此前正文只扣除共 32px，槽宽仅 16px，于是多轮对话时整个轮次刻度列被隐藏。

现在两侧共留 96px，槽宽为 48px。导航条自身需要 `left: 12px` 加 `width: 28px`，共 40px，正好还剩 8px 与正文隔开。

主会话的 74px 阈值原本是为了避开 10px 宽的内置宽度把手，以及把手两侧的安全区；本插件已经隐藏了把手，所以只需要保住原生 48px 这一档。插件在 `@container (width >= 48px)` 中解除 74px 档对主会话导航条的隐藏；槽宽不足 48px 时仍沿用原生隐藏规则，不会让导航条压进正文。

该规则只针对主会话正文里的 `<nav aria-label>`，不改变轮次导航的 DOM、虚拟滚动或交互逻辑。

## 会话面板停靠

在自动最大宽度下，宿主的原会话面板探测（dock probe）会按当前内容宽度计算，认为没有空间停靠面板，于是关闭面板后只能以 overlay 打开。新插件在主会话的 dock probe 上覆盖 `--dsh-session-panel-reserve-room`：

```css
[data-conversation-content][data-conversation-variant='main'] [data-session-panel-probe] {
  --dsh-session-panel-reserve-room: clamp(
    0px,
    calc((round(nearest, 100cqw, 1px) - 640px - clearance - 16px - panelClear - panelEdge - panelMin) * 10000000 + 1px),
    1px
  ) !important;
}
```

实际代码使用 `--dsh-composer-side-clearance`、`--panel-clear`、`--panel-edge`、`--panel-min-width` 变量，当前值分别为 16px、40px、8px、300px，阈值是 1020px。也就是说：

- 视口至少 1020px 时，探测报告“可以停靠”。点击会话面板按钮会切换为停靠；停靠后宽度公式自动收窄内容并让出 348px。
- 视口不足 1020px、即使把内容缩到最小 640px 也放不下面板时，探测为 0，宿主沿用自己原来的 overlay 行为。
- 面板隐藏时（`pinned` 偏好关闭），宽度公式没有 reserve，重新拿回全部可用宽度。

会话面板入场/退场时宿主会给滚动区加 160ms 的 padding 过渡。插件在宿主放置 `data-session-panel-moving` 标记的同一时段，对 `--dsh-chat-content-width-resolved` 使用相同时间与曲线的过渡，避免宽度突变造成短暂横向溢出。

## 宽度把手

自动宽度下不需要手动拖拽；插件隐藏 `[data-width-handle]`，避免显示可拖动但没有效果的把手。停用插件后把手会恢复，宿主自己的 `localStorage['dsh.conversation.contentWidth']` 偏好从未被修改，所以原有的手动宽度设置也会完整恢复。

## 范围和限制

- 只匹配 `data-conversation-content[data-conversation-variant='main']`，嵌入会话（`embedded`）使用宿主原宽度。
- 依赖 DSH 0.3.0-rc.5 的内部 CSS 变量与属性名（`--dsh-chat-content-width-resolved`、`--dsh-conversation-column-width`、`--dsh-conversation-viewport-width`、`--dsh-chat-end-reserve`、`--dsh-session-panel-reserve-room`、`--dsh-chat-content-width`、`data-session-panel-probe`）。DSH 升级后若这些名称、轮次导航的容器查询或公式变化，需要重新适配。
- 插件不修改 DSH 安装目录、不写 profile 文件、不占用网络端口。Client 入口在 `ctx.effect` 内注入单个 `<style data-plugin="dsh-chat-auto-width">`，停用或热重载时由清理函数移除。

## 验证记录

验证环境：Windows Desktop，DSH `0.3.0-rc.5`（Web 客户端），系统显示缩放 100%。通过系统截屏逐像素量测输入卡片宽度与正文左侧沟槽；插件由 DSH 插件管理器从本地目录安装，安装返回 `stage: enable`、`application: applied`、`warnings: []`；修改后热重载即生效，`node --check client.js` 通过。

验证窗口为 1483×1400，左侧栏展开，右侧会话面板停靠，当前会话有两轮：

| 版本 | 输入卡片宽度 | 正文左侧沟槽 / TurnNavigator 槽宽 | 轮次导航条 |
| --- | --- | --- | --- |
| 修改前（扣除共 32px） | 846px | 16px | 隐藏，主会话 `nav` 为 `display: none` |
| 修改后（扣除共 96px） | 782px | 48px | 恢复，当前两轮各显示一条刻度（历史轮次灰色、当前轮次高亮） |

- 输入卡片比修改前窄 64px，即两侧各让出 32px 给导航条所需的最小 48px 沟槽；正文、输入框和会话面板预留仍共用同一个 resolved 宽度。
- 导航条刻度位于正文左侧沟槽内，正文起始位置与其保持间隔，没有被覆盖。
- 将窗口改为 1759×1082 后再次截屏量测：输入卡片为 1026px，左侧沟槽按新宽度重新排布；会话到第三轮时显示两条历史轮次的灰色刻度和一条当前轮次的高亮刻度，说明导航条继续随窗口与对话轮次更新。
- 宽度仍完全由宿主的 `--dsh-conversation-column-width`、`--dsh-conversation-viewport-width` 与 `--dsh-chat-end-reserve` 驱动，没有新增定时器、DOM 写入或布局监听。
