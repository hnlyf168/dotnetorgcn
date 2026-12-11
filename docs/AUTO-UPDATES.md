# 官网自动更新

## 版本与公开数据：GitHub 云端

`.github/workflows/deploy.yml` 每 6 小时运行一次（北京时间约 02:23、08:23、14:23、20:23），也支持 Actions 中手动运行。

构建时执行 `npm run data`，按稳定仓库 ID 同步 GitHub 归属、Star、Fork、最近推送、最新正式 Release，以及所有已配置 NuGet 包的版本和下载量。安装命令根据它实际使用的包更新；应用发行版和 NuGet 协议库分别记录，不混用版本。

同步使用 GitHub 自带的只读 `GITHUB_TOKEN` 和 NuGet 官方节点，部署复用现有 Cloudflare Secrets，无需增加 API Key。同步结果通过构建产物发布到官网，并写入 Actions 运行摘要。云端构建不会将生成的快照推回源码仓库；源码中的中英文介绍由下方的每日任务维护。

正式包不会自动切换为预览包。已使用预览包的项目可以继续跟踪预览或转为正式包。上游失败或索引返回较旧版本时保留现有数据，单个包失败不丢弃其他包；换版本时清除旧版本依赖信息。构建、内容检查及桌面／手机测试通过后才部署。

GitHub 的定时任务可能延迟；公开仓库长期没有活动时，GitHub 可能停用定时工作流，可在 Actions 中重新启用。

## 项目介绍：每日自动检查

当前 Codex 聊天已配置“自动更新 .NET 社区官网介绍”，每天北京时间 09:00 核对 README、发行说明、NuGet 和组织新增项目。

任务按可靠证据更新中文和英文介绍、功能、安装步骤、兼容范围、文档链接和必要示例；区分已发布版本和主分支开发内容。确有改动时，完成检查后提交 GitHub main 并跟进 Cloudflare 上线，没有实际变化时不制造重复提交。提交历史保留文字变更记录。

这是本机 Codex 定时任务，需要这台电脑的 Codex 可运行且授权有效；可在 Codex 的 Scheduled（定时任务）中查看、暂停或修改。它不需要额外的模型 API Key，设置为仅失败时通知。电脑离线不会影响 GitHub 云端的版本同步。

如需介绍更新也在电脑关闭时运行，需要另行部署云端内容整理服务；当前配置未增加该服务。

## 开发与核验

```powershell
npm run data -- --dry-run
npm run build
npm run check
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run test:e2e
```

`--dry-run` 读取上游并输出报告，不改写内容。普通 `npm run data` 更新 `content/projects.json` 和 `content/live-snapshot.json`，保留人工整理的中英文描述。
