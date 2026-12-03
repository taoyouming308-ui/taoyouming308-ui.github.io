# 库存签名状态的本地私有队列（隔离候选）

2026-12-03，已合入正式 main `6f5b9197afe064a8e1fcbac61ddbd4df08a435a4` / v693。仅完成本地队列与消费端状态验证，没有云端投送、生产配置、调度安装或发布。

后续的[服务端投送候选](inventory-snapshot-relay.md)已在隔离环境验证。以下私有桶方案或“远端投送未实现”是本阶段的历史记录。

## 解决的问题与边界

上一阶段只有采集器输出单个签名文件。现在增加独立的 `scripts/mgj_inventory_outbox.py`：验证专用公钥、公司/门店/商品范围、完整数量、字段白名单与5分钟有效期，然后原子替换本地 `current.json`。后续传输方可以消费这个固定格式，但不能因此省略服务端验签、范围校验和过期处理。

该程序没有网络库或上传模式，不读取 Supabase service-role、Cookie、现有同步状态或运行锁，也不查询美管加。Mac 不需要生产 service-role。所有输出回执固定带 `localOnly=true` / `cloudDelivered=false`，不能用于声称已完成生产投送。

采用单机单写者队列是当前候选的范围选择。文件锁只证明这台机器上的串行替换，不能证明多台机器或云端的写入顺序。远端投送仍需服务端入口和并发顺序方案，不能把本地文件锁当作云端CAS。

## 数据与顺序

- 仅两个既定门店，目录层级固定为 `<私有队列>/<companyId>/<storeId>/inventory-read-v2/current.json`，没有自定义远端对象路径。
- 只接受 v2 Ed25519 签名；信任文件严格包含 `keyId` / `publicKey` 两项，不能从正文替换信任根。实验公钥只能用于实验数据。
- 白名单拒绝成本、会员价、Cookie及任何额外字段；未知数量和单位保留 null，十进制字符串保持精度。不生成任何数量总和。
- 失败与暂缓也是新的签名批次：独立 `readBatchId`、真实尝试起止时间、`rows=[]`、来源更新时间 null、非原子标记。不得拿旧成功行签发新时间。
- 新状态的最早读取时刻必须严格晚于队列中上一状态的结束时刻。旧批次、交叠批次、同ID但不同内容一律拒绝。完全相同的签名状态可幂等读取，但仍先检查有效期，不延长原时间。
- 过期、未来时间、超过两分钟的区间、跨店、坏签名、重复ID、缺页、不明字段或损坏的旧队列均拒绝。已有文件不自动删除、回退或用新公钥强行覆盖。密钥轮换与损坏恢复需要独立审核方案。

服务端 `mgj-inventory-read.mjs` 对失败/暂缓也验证范围、批次、空行与时间；过期返回 stale。响应始终清空数量且不返回内部失败原因。不再接受一个缺时间或夹带商品行的 `status=deferred` 声明作为合法来源状态。

## 本地存储与恢复

队列目录700、文件600，检查UID、普通文件、单一硬链接及非符号链接；队列不能放在现有 `~/.hermes` 或代码仓库中。输入和公钥文件必须是独立的600私有文件且不在队列内。

持有独立 `.writer.lock` 后读取旧状态，临时文件写入并 fsync，再同目录原子 replace，最后目录 fsync 和读回比对。不会改变现有业务锁或调度。锁忙立即返回拒绝，不等待，也不删除/替换锁文件。临时文件清理仅针对本次调用自己创建的文件。

replace之前失败保持旧文件；replace之后若目录落盘确认或读回失败，调用可能返回失败而新文件已经可见。不得据此盲目回退：下一次读取并验签确认实际状态，仍在有效期内时重试相同签名可幂等确认。本地原子替换不承诺云端原子性或跨店事务。

## 使用与可复验入口

```sh
# 只操作显式指定的本地私有文件；没有 upload/apply 或调度模式。
python3 -B scripts/mgj_inventory_outbox.py \
  --store ziyou \
  --envelope /PRIVATE_TASK/signed-state.json \
  --trust-config /PRIVATE_TASK/public-trust.json \
  --outbox /PRIVATE_TASK/outbox

/usr/bin/python3 -B -m unittest scripts/test_mgj_inventory_outbox.py scripts/test_mgj_inventory_source.py
ZYSYR_HOOK_PYTHON=/usr/bin/python3 node scripts/test-mgj-inventory-signed-pipeline.mjs
node scripts/test-mgj-inventory-read.mjs
node scripts/test-mgj-inventory-storage.mjs
node scripts/test-mgj-inventory-api.mjs
```

新增15项本地队列测试涵盖原子失败、跨进程写者竞争、过期、幂等、顺序、坏签名、字段白名单、私有权限、链接与损坏状态。跨语言测试实际经过 Python签名→本地队列文件→WebCrypto验签→有范围的服务端投影，依次验证成功、暂缓、失败、过期。数据、账号、私钥均为合成测试，文件来自独立临时目录，不访问真实来源或云端。

本次没有增加美管加真实查询，不把之前采集的库存改时间重新投送。已有真实采集仅可按原始时间回放，当前时钟应拒绝进入新队列；这与当时两店真实数量对账是不同的验收项目。

## 尚未完成

专用生产签名身份、服务端接收与远端写入顺序、失败/暂缓远端投送和回读、真实账号权限、Deno类型检查与完整发布门禁仍未完成。不得通过在Mac配置service-role、盲目upsert同一路径、自动续期旧结果或关闭已有同步来绕过这些步骤。当前App生产接通状态不变。
