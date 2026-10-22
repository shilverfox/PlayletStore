# App Upgrade API · B12 / C30

自部署 Node24.19.0 + SQLite，默认 `127.0.0.1:9900`。这是独立的升级元数据服务，复用 [config-api](../config-api/README.md) 的凭证、P256签名、不可变历史、CAS、审计与SQLite锁实现；数据目录和签名配置独立，不连接或修改正在运行的C29服务。没有SaaS或新npm依赖。

服务由外部升级路由和进程内 config core 组成：core只监听随机 `127.0.0.1` 端口，公网反向代理只转发9900。该同机core不作为公开API，不把它当作恶意本机进程/被盗publisher凭证的隔离边界；客户端仍严格验签、声明、阈值和编译目标。9900不能直接使用普通 `configs` 路由绕过升级字段校验。`/health` 返回底层core健康字段（service=foundation-config），明确体现复用关系。

## 启动

使用 [upgrade.example.json](upgrade.example.json)。其 `.invalid` 内部页面是待部署占位值，不表示已可安装；真实部署需配置实际自有HTTPS安装页面，并把同一catalog编译进宿主。public与internal必须各自登记对应环境/渠道目标，不能复用internal URL冒称公开商店。

P-256 PKCS8 PEM私钥、32—256字符bootstrap token分别保存为0600常规文件，拒绝symlink/过大secret。配置路径相对配置文件解析；不能把secret内联配置或加入URI。开发与测试使用独立临时目录，不启动已有9800 fixture。

```sh
APP_UPGRADE_API_CONFIG_FILE=/secure/upgrade.json /Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node services/app-upgrade-api/server.mjs
```

可通过PORT/BIND_HOST覆盖监听，默认9900；监听输出只有端口，失败只有稳定消息。正式入口在自部署反向代理终止TLS。单目录单writer、OS可释放的SQLite EXCLUSIVE锁、WAL/FULL事务；第二实例拒绝。新增catalog完整SHA256 pin于 `upgrade-catalog.sha256`，重启更改编译目标/URI/说明未经迁移将拒绝，不让用户突然打开不同渠道。已有config.sqlite而缺升级profile pin时，在打开数据库前拒绝，不能把既有C29目录静默接管。首次初始化若崩溃留下这个间隙同样安全阻断，需要受控运维恢复，不自动补pin采信未知历史。迁移须先交付可信新宿主和明确数据迁移方案；不删除pin绕过历史。

## 编译声明与策略

catalog：`{targets:[{id,appId,binaryAppId,environment,channel,platform,distribution,label,uri}],reasons:{reasonId:text}}`。`appId`为发布应用逻辑标识，`binaryAppId`为具体package/bundle ID；宿主使用编译expectedHostAppId与真实AppInfo核对。目标ID在catalog全局唯一，完整app/env/channel/platform匹配；public Google Play URL中的package必须等于binaryAppId。URI/原因文案只来自可信编译catalog，元数据只选targetId/reasonId，不能注入任意URL/表达式/JS。

public当前支持官方文档已核验的 Android `https://play.google.com/store/apps/details?id=<package>` 和 iOS `https://itunes.apple.com/app/id<storeID>`；internal只允许静态HTTPS页面（无query、凭证、hash）。Harmony内部HTTPS元数据可登记；公开AppGallery格式本批没有核验到可读官方正文，明确unsupported，不能以第三方示例补入任意scheme。URI能力不等于当前二进制已注册openAppStore。

策略输入：

```json
{
  "platform": "ios",
  "runtimeId": "ios:sha256:<64hex>",
  "expectedRevision": 0,
  "ttlMs": 3600000,
  "policy": {
    "minimumVersion": "1.0",
    "recommendedVersion": "2.0.0",
    "minimumBuild": 1,
    "recommendedBuild": 2,
    "targetId": "internal-ios",
    "reasonId": "binary-compatibility"
  }
}
```

服务规范化1/1.0/1.0.0为1.0.0，三段整数0..999999；不接受前导零、prerelease、四段或空段。build为0..MAX_SAFE_INTEGER整数。minimum不得高于recommended（版本与build各自检查）；策略变更只能新revision。模块ABI拒绝和此升级策略不同：必须为**旧宿主当前runtimeId**登记target/发布策略，告诉旧host需要哪个新binary，不用新runtime元数据混充旧runtime。服务不分发APK/IPA/HAP或bundle，不自动下载。

## HTTP v1

`S=/v1/apps/:app/environments/:environment/channels/:channel`，JSON≤64KiB，Authorization Bearer。环境development/staging/production。GET current/history只接受platform/runtimeId，重复参数由core拒绝；其他路由拒绝query、URL token、编码路径。headers/body有界，慢body结束后core重新核对凭证TTL/撤销，失效不提交。

| Method/path                                         | 权限与数据                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| GET `/health`                                       | 无；底层健康                                                                                                 |
| POST `/v1/apps`                                     | bootstrap，`{appId,channels,targets:[{platform,runtimeId}]}`；声明由服务固定生成，不能提交自定义features/URL |
| GET `/v1/apps`                                      | bootstrap；最多200                                                                                           |
| POST `/v1/apps/:app/targets`                        | bootstrap，`{platform,runtimeId}`；注册旧host runtime，不能覆盖                                              |
| POST/GET `S/credentials`                            | bootstrap/credentials；角色、ttlMs、audienceId、可收窄permissions；新token只当次返回                         |
| DELETE `S/credentials/:credentialId`                | credentials；`{}`撤销                                                                                        |
| POST `S/upgrades`                                   | write；上述策略→新revision                                                                                   |
| POST `S/upgrades/rollback`                          | write；`{platform,runtimeId,expectedRevision,sourceRevision,ttlMs}`复制历史为新revision                      |
| GET `S/upgrades/current?platform=...&runtimeId=...` | read；与C29同格式signed envelope，payload.config.features是固定升级声明字段                                  |
| GET `S/upgrades/history?platform=...&runtimeId=...` | history；最多200                                                                                             |
| GET `S/audit`                                       | audit；最新200，无secret                                                                                     |

admin/publisher/reader/client权限和认证合同继承config-api：bootstrap只能setup/凭证管理，不能发布；有限TTL scope publisher写入，reader不能写；签名audience来自实际credential而非query。政策/credential TTL1秒—24小时可收窄；实际signed expiresAt为两者较小值。签名scope完整绑定app/env/channel/platform/runtime/audience+declaration SHA/revision/issuedAt/expiresAt，历史同revision不可改；reader续期只可缩放同一不变策略的有效期。

私有新token响应须交付到宿主secure credential provider；不能打入APK、catalog、查询参数或终端日志。读取客户端与adapter例见 [package README](../../packages/foundation-app-upgrade/README.md)。

## 运维与门禁

停writer、关闭服务后备份完整专用data目录（包括WAL/SHM和catalog pin）及独立密钥；不要复制运行中主SQLite文件当可靠备份。恢复旧DB低revision会被已使用客户端安全floor拒绝；显式recoverTrusted也拒绝低revision。签名轮换先编译可信新key，再切service新key，保留旧缓存所需旧公钥；provider独立rotation/撤销，不能清除客户端安全历史。TLS、镜像发行、容量告警、凭证/历史保留期与生产速率限制仍需实际部署门禁，不能以本地主机HTTP替代。

Node24: `node --test services/app-upgrade-api/service.test.mjs packages/foundation-app-upgrade/upgrade.test.ts`。当前 **23/23**（8真实HTTP/SQLite/CLI/P256/主机FS，15共享策略/adapter合同）。实际mobile商店打开、正式host入口零bundle请求、二进制安装与三端设备证据本批未提供；B11二进制不包含这些新代码。
