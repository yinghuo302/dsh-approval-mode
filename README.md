# DSH-Approval-Mode

DSH 审批模式插件。在 DSH 窗口的权限下拉框（Read Only / Workspace Write / Full Access）旁边加一个「审批模式」按钮，权限可以保持 **Workspace Write**，审批模式选「工具免审」——普通工具调用自动放行，但文件操作仍被沙箱限制在工作区内，比切到 Full Access 更安全、更方便。

> [!IMPORTANT]
> 「工具免审」会跳过普通工具调用的审批，但工作区外提权仍询问；「AI审批」先由模型审核，未获批准时转人工；「绕过审批」会自动批准所有工具调用（含提权，高风险）。
> - **工具免审**：普通工具调用自动放行；**工作区外写文件、命令提权仍会弹窗**，由你决定是否放行这一次。
> - **AI审批**：指定模型逐项审查完整工具调用及权限请求。模型明确批准才自动执行；拒绝、无法判断或失败时转人工审批。
> - **绕过审批**：所有工具调用自动批准，包括提权（高风险）。
>
> 只在完全信任当前任务时使用，用完记得切回「默认审批」。
> 当会话权限为 Full Access 时，DSH 本身不会发起审批请求，此模式不生效。

<img width="998" height="169" alt="image" src="https://github.com/user-attachments/assets/76763839-e8c1-4dcf-9a4f-00d94b5110b3" />

## 功能

- 按钮在输入框工具栏、权限选择旁边，样式和权限控件一致
- **默认审批**：和 DSH 原有行为一样，工具调用需要点击批准
- **工具免审**：普通工具调用自动批准；工作区外写文件、执行命令所需的提权仍会弹窗，由你决定
- **AI审批**：仅在 DSH 原本会请求审批或 Bash 请求更宽沙箱时，由配置的审批模型（未配置时沿用当前默认模型）审查完整调用；AI 明确批准则放行，拒绝、不可用、超时或输出无效时转人工审批。旧的两种 AI 模式均迁移为此行为。
  若 Bash 通过字面路径调用 workspace 内脚本，会在不执行脚本的前提下读取脚本及可解析的 shell `source`/子脚本（最多 6 个文件、每个 8 KiB、总计 16 KiB），脱敏后交给当前默认模型。动态路径、越界路径或无法完整检查时按审核不可用处理；超出大小/数量/深度限制时，原会话只会收到“简化或拆分脚本后重试”的中性提示。脚本内容不写入历史，但会发送给配置的模型服务；常见凭据会脱敏，不能保证覆盖所有秘密。普通工具错误不会透露由 AI 参与审批，模型的具体拒绝理由仅保留在审批历史和 Host 日志。
  对 `plugin_manager`，AI 可收到最近最多 3 条直接用户消息以核对操作意图；不包含助手/工具/注入消息，且不会写入审批历史。
- **人工审批超时**：默认 60 秒；插件设置中可调整为 0–86400 秒，0 表示永不超时。适用于默认审批、工具免审中的提权审批，以及 AI 审批转人工；超时自动拒绝。绕过审批不会产生人工审批。有限超时使用可取消的嵌套审批请求，宿主会记录内外两组审批审计事件。
- **新会话沿用最近模式**：在某会话或设置中选择模式后，新建聊天会预选最近使用的模式；已有/恢复的会话不被改写。尚无最近选择时使用设置里的默认值。
- **AI审批历史**：审批模式菜单可查看当前会话最近的 AI 判断，包含工具、时间、结果、请求权限和脱敏后的参数；本地最多保留 500 条。
  文件位于 `$DSH_HOME/approval-mode/ai-approval-history.json`（权限受限）；常见密钥字段会脱敏，但不建议把原始命令输出/参数当作完全无敏感信息。
- **绕过审批**：所有工具调用自动批准，含提权，不弹任何提示（高风险）
- 切换立即生效，并按会话持久保存
- 绕过模式下按钮显示为橙色；提权除外用空心盾牌，全部绕过用闪电
- 权限为 Full Access 时，按钮置灰并显示「绕过审批」：DSH 不再发起审批请求，模式不可切换
- 审批模式只保存在插件配置和会话设置文件中，不会作为消息注入对话上下文
- 在插件管理器中打开 `dsh-approval-mode` 的配置页面，可设置默认审批模式和审批模型，查看所有会话的审批审计、记录数量和文件占用字节数。清理会删除所有会话的审批历史，需在页面二次确认，不会删除会话或其他设置。

## 配置

| 配置项 | 含义 |
| --- | --- |
| `defaultMode` | 尚无最近选择时，新会话使用的初始审批模式 |
| `reviewerProvider` | AI 审批专用 Provider ID；留空则沿用当前默认模型的 Provider |
| `reviewerModel` | AI 审批专用 Model ID；留空则沿用当前默认模型的 Model |
| `manualTimeoutSeconds` | 人工审批等待秒数；默认 60，0 表示永不超时，最大 86400 |

配置页面提供 Provider 和 Model 下拉列表，选项来自当前已注册的提供商和其模型目录；选择「跟随当前默认值」会继承默认字段。切换 Provider 会重置已选 Model，已保存但未列出的 ID 则保留并标注。Provider 与 Model 可以只覆盖其中一个；未填写的部分分别从当前默认模型补齐。例如只填写 `reviewerModel`，会在当前默认 Provider 下调用该模型。若 Provider 未注册，或审批调用明确因无效 Provider/Model 被拒绝（如 `NO_ADAPTER`、`MODEL_NOT_FOUND`、HTTP 400/404），插件会改用当前默认模型重试一次。模型目录是候选列表，未列出的 ID 仍会尝试；认证、限流或网络故障不会被当作 ID 无效，这些情况转人工审批。

工具栏选择会修改当前会话，并把该值保存为后续新会话的初始模式；已有和恢复的会话不会被覆盖。默认模式及审批模型写在插件 Config/profile patch；按会话模式及最近使用模式写在 `$DSH_HOME/approval-mode/sessions.json`。

> [!IMPORTANT]
> **从 DSH 0.1.6 及更早升级到 0.1.7+ 时**：0.1.7 换掉了旧的 settings 存储通道
> （`settings.yaml` 会被改名成 `settings.yaml.imported`），旧版本写入的**默认模式**在新宿主上
> 读不到了，请在「设置 → 插件 → dsh-approval-mode」里重新选一次。按会话的模式由插件首次
> 启动时自动迁移，无需手动处理。

## 安装

需要 [dsh CLI](https://github.com/deepseek-ai/deepseek-harness)（下界 `0.1.1-rc.2`，实测 `0.1.5-rc.2`、`0.1.7-rc.1`、`0.2.0-rc.1` 与 `0.2.0-rc.2`（manifest 兼容性检查），见下方版本说明）。

从 GitHub 仓库安装：

```sh
dsh plugin --profile web add github:NEVSTOP-LAB/dsh-approval-mode
```

> [!NOTE]
> `--profile web` 是默认 profile；其他 profile 把 `web` 换成对应名字即可。

> [!NOTE]
> **版本要求**：DSH `0.1.1-rc.2` 及以上（无上界）；已在 DSH `0.1.5-rc.2`
> （DSH Desktop 2.0.11）、`0.1.7-rc.1`（DSH Desktop 2.0.14）与 `0.2.0-rc.1`
> （DSH Desktop 2.0.16）；`0.2.0-rc.2` 通过当前宿主 manifest 兼容性校验（尚未做 GUI 端到端安装验证）。低于 `0.1.1-rc.2` 的宿主会被 dsh-market 标记为
> 「低于声明下界」，请先升级 DSH。
> 0.1.7 更换了 settings 服务的契约（插件 Config 取代命名空间），本插件两代都支持；
> 升级后默认模式需要重设一次，见上文「配置」。
> 0.2.0 起宿主不再声明任何 `@deepseek-ai/dsh-*` peer：插件不 import 带版本号的宿主包
> 插件不依赖带版本号的 DSH 运行时包，因此 0.2 的 DSH 不会把本插件判为不兼容。
> 开发、版本声明的判定依据与兼容性校验方法见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

建议锁定提交，避免后续更新改变实际内容：

```sh
dsh plugin --profile web add github:NEVSTOP-LAB/dsh-approval-mode#<commit-sha>
```

也可以从 [Releases](https://github.com/NEVSTOP-LAB/dsh-approval-mode/releases) 下载 tarball 安装：

```sh
dsh plugin --profile web add ./dsh-approval-mode-0.2.1.tgz
```

安装后确认组合层里出现该插件：

```sh
dsh --profile web --dump-config
```

启动后，输入框工具栏权限下拉框旁边会出现「默认审批」按钮。

卸载：

```sh
dsh plugin --profile web remove dsh-approval-mode
```

## License

MIT
