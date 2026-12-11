# 官网自动更新

## 版本与公开数据：GitHub 云端

`.github/workflows/deploy.yml` 每 6 小时运行一次（北京时间约 02:23、08:23、14:23、20:23），也支持 Actions 中手动运行。

构建时执行 `npm run data`，按稳定仓库 ID 同步 GitHub 归属、Star、Fork、最近推送、最新正式 Release，以及所有已配置 NuGet 包的版本和下载量。安装命令根据它实际使用的包更新；应用发行版和 NuGet 协议库分别记录，不混用版本。

同步使用 GitHub 自带的只读 `GITHUB_TOKEN` 和 NuGet 官方节点，部署复用现有 Cloudflare Secrets。同步结果通过构建产物发布到官网，并写入 Actions 运行摘要。普通版本同步不会将生成的快照推回源码仓库；源码中的中英文介绍由下方的云端任务维护。

正式包不会自动切换为预览包。已使用预览包的项目可以继续跟踪预览或转为正式包。上游失败或索引返回较旧版本时保留现有数据，单个包失败不丢弃其他包；换版本时清除旧版本依赖信息。构建、内容检查及桌面／手机测试通过后才部署。

GitHub 的定时任务可能延迟；公开仓库长期没有活动时，GitHub 可能停用定时工作流，可在 Actions 中重新启用。

## 项目介绍：GitHub Actions + Cloudflare Workers AI

`.github/workflows/update-introductions.yml` 每天北京时间约 09:00 在 GitHub 云端执行，电脑关机也不影响运行。它核对项目 README、英文 README、最新发行说明、已验证的 NuGet 版本及组织新增项目。也可在 Actions 中选择 `Update bilingual project introductions` 手动运行。

默认使用 Cloudflare Workers AI 的 `@cf/zai-org/glm-4.7-flash`。只对文档或版本指纹发生变化的项目调用模型，每次最多处理 6 个，后续运行继续处理其余项目；Star、下载量变化不会触发介绍重写。模型整理中文和英文介绍、功能、安装步骤、兼容范围和来源链接，区分已发布版本与主分支开发功能。

生成结果必须包含两种语言、真实来源引用和已知版本，且只能写入允许的文字字段。不会执行 README 中的指令，模型没有工具和仓库写入权限。未知链接、编造引用、超长或不完整 JSON 会中止本轮并保留原有介绍。首次指纹基于已有审核内容建立，之后的无实质变化检查只更新审核记录。

内容通过构建、内容检查和桌面／手机测试后，由单独的发布任务提交 GitHub main，并显式触发 Cloudflare 部署。期间 main 若有并发提交，正常推送会拒绝覆盖。审核记录和来源保存在 `content/intro-sync-state.json` 与提交历史中；失败详情见 Actions。无需运行本机 Codex，原本机定时任务在云端验证成功后停用。

### Cloudflare 模型授权

任务优先使用 GitHub Actions Secret `CLOUDFLARE_AI_API_TOKEN`，未设置时尝试现有 `CLOUDFLARE_API_TOKEN`。只具备 Pages 部署权限的 Token 可能无法调用模型；需要为同一账户创建带 **Workers AI Read / Edit** 权限的 Token，并保存为 `CLOUDFLARE_AI_API_TOKEN`。账户 ID 复用已有 `CLOUDFLARE_ACCOUNT_ID`，不要将 Token 发到聊天或提交到仓库。

Cloudflare 官方入口：进入 [Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai)，选择 **Use REST API → Create a Workers AI API Token**。详见 [REST API 授权说明](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)。

Cloudflare [Workers AI 额度和费用](https://developers.cloudflare.com/workers-ai/platform/pricing/)按账户计划与模型计量；本流程不会自动升级计划。通过变更指纹和每轮项目数限制减少重复调用，额度或模型接口错误时保留已发布内容。

可选 GitHub Actions Variables：`WEBSITE_AI_MODEL` 修改 Cloudflare 模型；`WEBSITE_AI_PROVIDER` 默认 `cloudflare`。如以后使用其他兼容接口，可改为 `compatible` 并设置 `WEBSITE_AI_BASE_URL`、`WEBSITE_AI_MODEL` 和 Secret `WEBSITE_AI_API_KEY`。

### 手动核验

- `probe=true`：只检查模型授权和 JSON 输出，不修改内容、不提交、不部署。
- `project=FunAsrNet`、`force=true`：忽略该项目指纹，完整执行一次介绍审核、测试和发布。
- 不指定项目：检查整个目录及组织新增项目。

新增项目按实际仓库身份、README 与可核实的同名 NuGet 包建档；自动生成中英文页面并进入现有目录和导航。不自动转移仓库或修改组织权限。

## 开发与核验

```powershell
npm run data -- --dry-run
npm run build
npm run check
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run test:e2e
```

`--dry-run` 读取上游并输出报告，不改写内容。普通 `npm run data` 更新 `content/projects.json` 和 `content/live-snapshot.json`，保留人工整理的中英文描述。
