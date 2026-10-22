# iOS 既有 Journal：604项主机回归验收

2026-10-21，基于CI46当前代码。此页记录既有V1 Journal主机行为，不代替S4 V2、真实Keychain、iOS SDK或设备验收。

- [x] 发现并修复测试路径别名问题：原工作目录使用`/var/...`，macOS F_GETPATH返回`/private/var/...`，旧strcmp未找到待关闭FD。Root只读打开自己的fixture文件，验证同dev/inode但字符串不同；测试工作目录创建后取realpath，生产代码未改。
- [x] 新隔离目录实际完整604项通过，耗时279.28秒，48个源输入运行前后精确一致；原始180秒超时和Root修复前失败均保留，不追改历史结论。
- [x] 576项恢复矩阵、4项真实FD关闭故障、4个实际自有子进程SIGKILL恢复通过。Root逐条核对604个唯一CASE_PASS、完整矩阵身份、4次closed=1及4个互异子PID/实际signal9。
- [x] 最大canonical账本524288字节，实际prepared峰值1573476、candidate峰值2097802；所需可用空间1638976，差1字节拒绝且零effects。
- [x] CI46通过，1135输入中1134项旧输入字节不变；仅一个测试wrapper更新，无生产代码更新。Node1353通过/750跳过/0失败，React七组与类型/lint通过。
- [x] 1371项源码、两次实际运行、修复前后wrapper、22个测试宏主机对象及runner/原始报告归档并逐成员重读核验。

macOS POSIX与CryptoKit真实执行，Keychain为显式合成backend，四个Kill切点针对既有V1协议。S4 V2跨进程恢复、实际Session/永久登记/非空DLR操作、Main38 SDK及端上验收继续待办。

证据：[604项Root验收](../../artifacts/p1-c05-legacy604-acceptance-root-r1/validation.json)、[CI46归档](../../artifacts/p1-batch15b-root-local-ci-r46-validation.json)、[路径别名证明](../../artifacts/p1-c05-legacy604-host-root-r1/canonical-fixture-path-proof.json)。

归档SHA256：`f3c60114a7debd56f4dbbc0b46a58c1cf8e1f516cd4e392266c119715370ce2f`，30134358字节。`releaseReady=false`。
