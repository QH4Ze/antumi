# 豆包 CLI

Antumi 通过官方 `doubao acp serve`（`@bytedance/doubao-cli`）接入豆包 CLI，复用通用 ACP driver。

## 运行要求

- 安装豆包 CLI：`npm install -g @bytedance/doubao-cli`，也可从「设置 → 外部智能体」一键安装。
- 在终端运行 `doubao login` 登录，或在「设置 → 账号」的豆包一栏点击「登录」或菜单里的「重新登录」。
- 豆包 CLI 底层依赖本机共享服务，因此 Antumi 只管理本机单个豆包账号，不做多账号切换。

## 额度余额（Windows / Linux）

Antumi 只读读取本机豆包 CLI 登录态（`%LOCALAPPDATA%\doubao_cli\doubao-cli-pc-login` 或 `${XDG_DATA_HOME:-~/.local/share}/doubao_cli/doubao-cli-pc-login` 下的 `device` 与 `<user_id>/session`），离线解密 Cookie（仅保留在内存、不落盘、不写回任何 CLI 文件），向 `POST https://www.doubao.com/alice/commerce/sale/subscription/quota/summary/` 查询当前可用点数/额度余额（`quota_remaining_amount`）与订阅方案（`current_subscription.display`）。

- 解密方式按平台区分：Windows 容器为 `DCSW1` + Windows DPAPI，在短生命周期 PowerShell 子进程里解密；Linux 容器为 `DCSL2`（`魔数 5B + nonce 12B + 密文 + tag 16B` 的 AES-256-GCM，AAD 为 entropy JSON），用同级 `doubao_cli/keys/` 下的 32 字节 `.key` 文件在进程内只读解密，不启动外部进程、不读钥匙串。
- 余额请求只用 CLI 自己的设备号（`device` 里的 id），不读取豆包桌面端文件，也不涉及签名；请求参数沿用接口协议常量（`os=windows`、`channel=win`），Linux 实测同样返回完整 `quota_remaining_amount`。
- 解密结果按 `device` / `session` 文件的修改时间与大小缓存：文件未变时轮询不会再次解密。
- 余额作为钱包读数显示在「设置 → 账号」和桌面端底栏，不参与自动例程的按周期额度排序。
- macOS 暂没有余额读数；登录态解密失败时显示刷新失败，而不是未登录。都不影响对话。

## 今日签到状态（只读，仅 Windows）

「设置 → 账号」的豆包一栏会只读查询今天的签到状态：已签到（含连续天数）、未签到，或活动未进行、已结束。未签到时右侧提供「打开豆包」按钮，打开本机豆包桌面端，由用户自己在里面完成签到。

- 查询只调用 `POST /alice/user/launch` 读取活动组，再调用 `POST /alice/ug/campaign/v3/detail/` 读取 `daily_signin` 任务的 `checked_in_today` 与 `continuous_days`。这两个只读请求使用 CLI 自己的设备号与 Cookie。`launch` 需要客户端协议版本字段 `pc_version` 与 `runtime_version` 才会返回签到活动，这两个版本号不写死，而是从本机豆包桌面端的 `manifest.json` 与最新前端日志的请求参数中只读获取（按文件修改时间缓存，文件变了才重读）。
- `launch` 成功但没有活动组，或详情里没有 `daily_signin` 任务时，显示活动未进行或已结束（飞书等账号可能没有此活动），不拿写死的活动组去猜。接口返回错误码或回答无法识别时仍显示查询失败，可以重试。客户端协议版本不被接受时，`launch` 也可能只是不返回活动组，这种情况目前和没有活动分不开。
- 不读取豆包桌面端的设备号、`web_id`、`tea_uuid`、`fp` 等设备参数，不提取 `biz.pak` 或任何第三方闭源 SDK，不生成 `a_bogus` 签名，也不伪造浏览器环境或点击埋点。
- Antumi **不会**调用签到写接口（`landing/report`、`landing/checkin`），不会代用户领取积分，也不会自动每天签到。
- 签到状态来自豆包的私有接口，并非面向第三方开放的 API；接口字段或客户端协议版本可能随客户端更新而变化，变化时只影响状态显示（查询失败，或显示为没有活动），不会产生任何写入或消耗当天资格。
- 非 Windows 平台不显示该状态，本机未登录时也不显示。本机找不到豆包桌面端版本信息（未安装或从未打开过）时提示先安装并打开一次，不发起猜测请求。
- 「打开豆包」按钮在 Windows 上从注册表读取 `doubaoapp` 协议登记的程序并直接启动，再把最小化或收到托盘的主窗口显示到前台；空的 `doubaoapp://` 链接只会后台启动或打开网页，仅在找不到程序或启动失败时使用。约 8 秒内没有出现主窗口时，提示用户手动打开。签到后回到 Antumi 窗口会重新查询状态，已签到时一并刷新余额。

## 参考与验证

- 在 Windows 11（豆包 CLI 2.41.1 + 豆包桌面端 2.40.20）实测验证了 PowerShell `.NET ProtectedData::Unprotect` 只读解密 `DCSW1` 登录态、`POST /alice/commerce/sale/subscription/quota/summary/` 额度余额查询，以及从本机桌面端动态读取 `pc_version` / `runtime_version` 后的 `launch → v3/detail` 只读签到状态查询（显示「今日已签到 · 连续 2 天」，与豆包桌面端一致）。
- 在 Linux（CachyOS，豆包 CLI 原生客户端）实测验证了 `DCSL2` AES-256-GCM 本地密钥容器只读解密、`device` / `session` 二进制结构复用，以及带完整协议参数请求 `quota/summary` 返回 `quota_remaining_amount` 余额；Linux 的 `quota/summary` 若不带完整参数只回百分比窗口，故沿用现有 `buildDoubaoRequestContext` 参数不变。
- macOS 的豆包 CLI 凭据存储格式尚未实测，因此当前版本仅在 Windows 和 Linux 开放余额（签到状态仍仅 Windows），其他平台静默降级，不产出读数。

## 跨平台适配参考

当前实现已将平台相关代码隔离在 `doubao-auth.ts`（凭据位置与解密）和 `doubao-api.ts`（只读请求参数与请求头），上层余额解析、签到状态与桌面端 UI 均平台无关。以下为补齐 macOS 余额和其他平台签到状态时的参考方向（**macOS 部分尚未实测，接入前需实机核验**）：

1. **CLI 登录目录**（已从 `@bytedance/doubao-cli/scripts/runtime.cjs` 核对）：
   - macOS：`~/Library/Application Support/doubao_cli/doubao-cli-pc-login`
   - Linux：`${XDG_DATA_HOME:-~/.local/share}/doubao_cli/doubao-cli-pc-login`
   - `doubao-auth.ts` 中的 `doubaoCliLoginRoot()` 已预留三平台路径。
2. **凭据解密差异**：
   - Windows 使用 `DCSW1` + DPAPI 加密 `device` 与 `<user_id>/session`。
   - Linux 实测为 `DCSL2` AES-256-GCM 容器，密钥为同级 `doubao_cli/keys/<64位大写hex>.key`（32 字节），AAD 为 `deviceEntropy()` / `sessionEntropy()` JSON；容器不记录密钥文件名，逐个尝试本地密钥即可，解密后 `parseDeviceId()` 与 `parseCookieJar()` 可直接复用。
   - 旧版 Linux CLI 用系统钥匙串（Secret Service）保护登录态，新版会提示迁移；Antumi 不读钥匙串，未迁移的登录态显示刷新失败，需按 CLI 的提示迁移后才能读取。
   - macOS 通常将主密钥或会话保存在 **macOS Keychain**（或使用本地密钥容器文件配合 Keychain 密钥）；接入时需注意避免在后台轮询时触发系统 Keychain 授权弹窗（符合 Antumi 只读不打扰原则）。
3. **只读请求的平台差异**：
   - 余额接口在 Linux 上沿用 Windows 的协议参数（`os=windows`、`channel=win`）即可返回 `quota_remaining_amount`，实测无需改动。
   - 签到状态查询需要的 `pc_version` / `runtime_version` 当前取自本机豆包桌面端的 manifest 与前端日志；其他平台需要补充对应客户端版本来源，目前 Linux / macOS 保持签到状态不可用。
   - 「打开豆包」按钮目前只实现 Windows 的本地可执行文件查找（从注册的协议命令读取）与启动，其他平台可按实测改为打开对应客户端或网页。
