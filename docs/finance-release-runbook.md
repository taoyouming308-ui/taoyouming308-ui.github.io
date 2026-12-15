# 财务 App 发布与验证清单

本文记录可复现的财务发布准备步骤和环境变量**名称**。不保存密钥值，也不授权任何人自动部署、应用迁移或修改生产账务。

## v702 财务照片兼容性验证

页面可以先在旧版接口下工作。历史 Word 优化与缩略图接口需要单独部署同一提交的 operations-api 及其共享模块。无数据库迁移。每次读取仍经会话、门店、凭证记录授权。短期复用限于同一工作进程、账户、角色、门店、证据记录、存储位置和 SHA-256 一致的文件，单个文件最多 12 MiB，最多 30 秒。更大文件仍走原路径。原件与登记哈希不一致时提示核对，不返回错误版本。

缩略图默认关闭。项目已具备[私有图片转换能力](https://supabase.com/docs/guides/storage/serving/image-transformations)且费用获得确认后，才在 Edge 配置 ZYSYR_VOUCHER_PREVIEWS=true。只为请求预览且不小于 512 KiB 的 JPEG、PNG、WebP 生成额外的私有短时链接。保留原格式、完整画幅和原图入口。关闭该开关即可恢复直接读取原图。不得把签名链接、原图或账务数据写进日志、离线演示或公共缓存。

在隔离环境运行 `node scripts/test-voucher-reading.mjs` 与 `node scripts/test-voucher-images-mobile.cjs`。另用获准的设备测试缩略图、失效重读、精确页翻页、横竖屏、连续滑动和切换门店。正式验收要分别记录 Edge 版本与页面版本，未在真机执行的项目须标明。

## 固定验证环境

### admin 已入账日报更正（v614）

- 授权限定唯一 active/Auth-bound/login_name=admin，保持原 company shareholder 范围；专属 capability 不绑定角色，不增加普通财务权限。只有未锁账、已确认且当前版本一致的日报可更正。
- 页面入口：已入账日报 → 更正已入账日报 → 填写原因并逐格核对 → 提交更正。更正期间禁止旧草稿自动保存；回复丢失只查询相同请求回执。真实日报必须由 admin 自己核对提交，部署不代操作。
- 修改、旧有效账冲回、新版审核/收入/逐格审计在同一数据库事务中；原凭证和不可变旧版本不删除。Storage 独立复制原件（不移动/覆盖）用于新版本唯一路径；失败或结果不确定时不删除归档副本。
- 私有更正辅助函数是生产入账函数的受限冻结副本。日后修改原管线时必须审核对应副本，尤其现金/卡金、来源映射及审核规则；独立权限不能成为绕过原金额校验的入口。
- 回滚权限：仅撤销 daily_report.correct_confirmed 专属 grant，再发布隐藏入口/停止路由的前向补丁。不要删除版本或复原真实财务历史；已提交的错误值应再经审核更正。测试脚本仅用隔离 tmpfs PostgreSQL 和合成浏览器，不使用生产财务数据。

| 组件 | 固定版本/来源 | 用途 |
|---|---|---|
| Node.js | `.node-version`（当前 `22.22.1`） | 静态检查与浏览器测试 |
| npm / Playwright | 根目录 `package-lock.json`；Playwright `1.62.1` | 安装锁定测试依赖、驱动 Chromium |
| Chromium | Playwright `npx playwright install chromium` | 隔离浏览器回归 |
| Python | CI `3.12` | 仓库 Python 测试 |
| Deno | CI `2.9.6` | Edge 类型检查 |
| Supabase CLI | CI `2.109.1` | 部署命令契约检查/受控发布 |
| PostgreSQL | CI 财务隔离测试 `17` | 仅合成数据的迁移/SQL 回归；禁用测试容器网络 |
| CI OS | GitHub Actions `ubuntu-24.04` | 可复现发布门禁 |

项目生产前端是无构建静态页面；不要为了运行财务测试而引入前端构建产物或将任何生产凭证复制到本机。

## 本地验证

从仓库根目录执行：

```sh
npm ci
npx playwright install chromium
node scripts/test-zysyr-validation-manifest.js
npm run test:finance
node scripts/check-version-sync.js
node scripts/check-release-integrity.js
```

`npm run test:finance` 与 Git pre-push 使用相同的 `scripts/zysyr-finance-test-manifest.json`。财务 SQL 用例需要 Docker；仅运行仓库指定的隔离测试容器，不连接生产数据库。若 Docker/Chromium 不可用，应将结果记录为“未验证”，不可跳过门禁后声称通过。

GitHub Actions 的权威检查是 `Validate shared app` 工作流。发布前必须确认目标 commit 对应的 Validate 和 Pages 工作流成功；本地通过不等于线上已发布。

## Supabase 环境变量名称

以下仅为代码读取到的名称，不代表每个部署目标都必须全部设置。按目标函数核对，使用 Supabase 项目安全设置，不把值写入文档、终端日志、Git 或截图。

| 变量名 | 使用范围 | 说明 |
|---|---|---|
| `SUPABASE_URL` | 多个 Edge Functions | 项目 API URL |
| `SUPABASE_SERVICE_ROLE_KEY` | 服务端函数 | 高权限秘密；只能由 Supabase 注入 Edge 环境，严禁前端、仓库、日志暴露 |
| `SUPABASE_PUBLISHABLE_KEY` 或 `SUPABASE_ANON_KEY` | 认证/迁移函数 | 前者优先，旧兼容后者；不是 service-role 密钥 |
| `ZYSYR_WORKER_SECRET` | `operations-api`、OCR/AI worker | worker 间共享鉴权秘密；部署到对应调用双方前先确认同步窗口 |
| `SILICONFLOW_API_KEY` | OCR worker；报表能力状态探测 | 可选 OCR 提供商秘密 |
| `SILICONFLOW_BASE_URL` | OCR worker | 可选，代码有默认值 |
| `ZYSYR_OCR_MODEL` | OCR worker | 可选，代码有默认值 |
| `ZYSYR_DAILY_CODEX_BRIDGE_URL` / `ZYSYR_DAILY_CODEX_BRIDGE_TOKEN` | `operations-api` 日报识别桥 | 外部桥接地址与秘密；需单独验证连通性、token 轮换和失败回退 |
| `ZYSYR_DAILY_CODEX_MODEL` | 日报识别桥 | 可选模型标识 |
| `ZYSYR_AI_API_KEY` 或 `DEEPSEEK_API_KEY` | `operations-ai-worker` | AI 提供商密钥；前者优先 |
| `ZYSYR_AI_BASE_URL` / `DEEPSEEK_BASE_URL` | AI worker | 可选，代码提供默认值 |
| `ZYSYR_AI_MODEL` / `ZYSYR_AI_PROVIDER` | AI worker | 可选，代码提供默认值 |
| `OPENAI_API_KEY` / `AESTHETIC_COACH_MODEL` | `aesthetic-coach` | 非财务主链路的美感教练功能 |
| `KNOWLEDGE_COLLECTOR_MODEL` / `KNOWLEDGE_REVIEW_MODEL` | `aesthetic-learning` | 非财务主链路的知识整理模型 |

CI 通过代码类型检查和 CLI 参数契约，不读取生产秘密，也不证明线上变量齐全。每次 Edge 部署前应在 Supabase Dashboard 对照目标函数所需名称确认“已配置/有意未配置”，只记录状态，不复制变量值。

## 数据库迁移与 Edge 发布边界

1. 先检查 `git status`、分支、commit、发布版本同步；修改前确认归档备份和回滚 commit。
2. 运行上方本地/CI 门禁，检查 Supabase CLI 版本为 `2.109.1`。
3. 只读列出本地迁移与目标项目迁移历史，核对时间戳和 SQL 内容。该仓库缺少可直接代表生产的完整 `supabase/config.toml`；生产基线包含既有员工表。禁止通过伪造真实 `auth.users`、跳过 baseline 或重写远端 migration history 让整库重放“变绿”。
4. 对拟应用迁移先执行 `supabase db push --dry-run --linked --include-all`，把差异交由获授权维护者审阅。dry-run 仅列计划，不是已应用或安全证明。
5. 数据库迁移与 Edge Functions 分开发布、分开验证。任何影响财务金额、历史账、RLS、登录/会话、对象权限的迁移，须先说明影响、备份与回滚方案并取得明确确认。
6. 只有获授权后，才应用已审阅迁移或部署函数；部署后读取线上函数版本/状态/源码标记、JWT 设置和必要的无会话拒绝探针。`verify_jwt=false` 必须与代码内部身份鉴权一起检查，不能单独视为安全或不安全结论。
7. Pages 发布单独确认：线上无缓存读取版本号、HTML `data-version`、各运行时脚本 cache-buster 一致；记录 Pages workflow 成功。函数部署成功不能代替前端发布验证。
8. 使用已授权的真实测试角色执行只读/必要最小操作矩阵。未取得财务/股东账号或门店授权前，记录为“待验收”，不借用生产账号，不写入真实账务。

## 尚未由仓库自动证明的事项

- 生产秘密值存在且与目标函数匹配（只能在项目安全设置中核验）。
- 全量生产迁移顺序/基线可在一次性隔离项目完整重放；历史员工表和身份是受控基线。
- 生产数据库、Storage 原件的异地备份以及真实恢复演练；工程归档不含这两类数据。
- 真实财务/股东账号、跨门店隔离、Safari/iOS/iPad 和弱网月结验收。
- 生产部署、迁移、权限调整、PITR 开启或账号会话撤销。

这些项目必须在上线表中独立标为阻断或待验收，不能因本清单、类型检查或 CI 通过而自动关闭。
