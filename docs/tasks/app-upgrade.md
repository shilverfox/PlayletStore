# B12 / C30 宿主二进制升级引导

2026-10-14依据方案17.8、C30/B9-14验收清单，实现独立 [共享能力](../../packages/foundation-app-upgrade/README.md)、[自部署元数据服务](../../services/app-upgrade-api/README.md) 与React引导组件。仅新增这些包/服务/本报告，不修改RootHost、Boot、C29现服务/provider/fixture、ReleaseHost、权限/图片、主看板或现有native注册。B11二进制与设备证据不能复用为B12运行证据。

## 已交付合同

专用Node24+SQLite服务默认9900，复用现有可信配置P256、scope/audience/runtime/declaration digest、不可变revision、有效期、CAS、scope有限TTL权限、审计、rollback为新revision。专用数据目录/签名配置/完整catalog pin，改URI未经迁移拒绝重启。公开路由只允许升级字段，任意URL/脚本/表达式不进入策略。配置建议选编译targetId，target精确匹配app/env/channel/platform与binaryAppId，原因文本也静态编译；internal与public发行分离。

客户端复验签名与sealed cache/floor，升级存储domain `foundation-app-upgrade-v1`，同scope/声明也不共用C29 scopeKey。真实AppInfo用编译expectedHostAppId核对；当前iOS合法hostVersion1.0、buildId"1"支持，版本1/1.0/1.0.0规范为1.0.0，数值版本三段/安全整数build分别比较，未知format稳定失败而不是忽略。minimum任一未满足即mandatory，不触发任何module工作；recommended只建议，延期默认1小时/同revision当前会话，取消不改变兼容判断。

离线未过期可信缓存继续要求minimum；无策略/坏签名/旧响应/账户环境混淆/TTL到期/存储error阻断业务入口并保留内置恢复。独立显式recoverTrusted在线验签，不清secure history/不降低floor。entry默认15秒/8未settle任务，打开默认10秒/1未settle任务；逻辑取消/timeout不释放未完成物理工作quota、迟到结果不允许mount/显示opened。打开错误与unsupported不重新放行下载。React引导有真实按钮、错误/取消/重试/恢复文本；不markHealthy或声称已安装。

## 测试与实际证据分层

| 层级                            | 本批证据                                                                                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 已写实际接口                    | 共享client/controller/transport/native binding adapter/React Guide；Node可启动API，签名元数据current/publish/rollback/有限TTLcredentials/audit                                                                          |
| 主机共享合同                    | 15/15：AppInfo规范化、编译目标/阈值、mandatory零派发、revision变换/TTL/late dispatch与物理quota、取消迟到、unsupported/OS假ack/秘密脱敏                                                                                 |
| 主机真实HTTP/SQLite/CLI/P256/FS | 8/8：socket认证/期限/撤销/环境、真实签名验证、并发CAS/同revision改策略拒绝、rollback审计、关闭重启、catalog pin、独立FS/flock cache/floor/合法旧file replay/显式recover、slow body过期拒绝、CLI0600secret/start/restart |
| React实际组件renderer           | 4/4：真实引导按钮/mandatory恢复、optional延期timer/同revision取消、取消打开晚到ack拒绝、provider错误不露secret/存储错误仍有retry/recovery；不是设备或正式Host caller                                                    |
| 源码质量                        | 独立strict TS source/tests/React、typechecked ESLint+React hooks、Prettier；无新依赖                                                                                                                                    |
| Native发行构建                  | 本批没有；缺openAppStore provider/注册，实际unsupported                                                                                                                                                                 |
| A/I/H设备与公开渠道             | 本批没有；不得声称C30整项完成，不能复用B11包                                                                                                                                                                            |

测试没有启动9800/既有fixture、操作设备或运行用户商店。真实服务测试仅随机loopback端口、独立temp目录。完整可复跑命令在package README；测试计数单列27（23 Node+4 React），不改统一verifier或全局截点。

## 必须由Root续验

正式Host下载前/异步阶段/mount/onReady/healthy，与C29 module-policy和已有正确launch票据整合；组合不能过滤后假healthy。实际加载中失效需取消owned下载/ModuleInstaller.cancelLaunch/native组合票据，running实际unmount并提示fresh realm，不能说JS代码已卸载。安全恢复独立始终可达，raw错误不显示。

原生注册冻结接口见package README，A/I/H必须精确校验compiled tuple+自身binary，OS实际ack后才opened；本批不提供或假注册它。实跑最低host零bundle HTTP计数/不循环、合法当前host、正确平台渠道商店、offline/缺商店/打开失败/取消/重新启动新binary，以及独立upgrade enrollment/watermark跨进程回放保护。Harmony公开AppGallery格式和OS打开能力未可读官方核验，保留明确unsupported/待任务，不能以任意URI或商业托管SDK替代。

当前参数初值已记录，延期/取消为客户端会话偏好，不宣称跨重启保存。生产TLS、发行签名/渠道接入、备份恢复/轮换、历史/凭证容量保留与速率限制仍需服务部署验收。官方URI依据与2026-10-14核验日期已在package README贴近对应claim；不把官方支持URI等同于本应用已上架或已可安装。
