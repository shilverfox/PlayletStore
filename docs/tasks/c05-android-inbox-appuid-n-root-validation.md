# C05 Android Inbox Files：N 阶段独立验收

后续补充：G/L已独立验收，三owned包和5558精确清理完成，见[Root清理报告](../../artifacts/p1-c05-root-appuid-ngl-cleanup-r1-validation.json)。下方pending为原N冻结时状态，原归档不改。

- [x] 主 agent 逐字节复核候选352成员归档、N/G/L的六份完整生产 TU、APK和实际dex；生产 SHA 与主工程一致。N APK独立v3签名、应用身份和无权限清单检查通过。
- [x] 仅新建独立API34模拟器5558中的N包实际执行，默认 Context factory/private AndroidBackend，系统ART JSONObject；未使用host Backend模型。四个不同PID、实际UID/GID10141，N0/N1/N2/N3分别7/12/6/15，共40条唯一命名断言通过。原始JSON、driver、UI XML、dumpsys与目视四张截图一致，现场N3再次只读取得的原始bytes与冻结结果完全一致。
- [x] 实际覆盖缺根不创建、明确由探针建立synthetic物理材料后的RW、临时文件发布与原inode保持、sync/read/remove、完整阶段后的冷进程复读、leaf/root预算边界。
- [x] 200次正常及200次callback异常是循环迭代，不另计400项。原探针FD过滤只覆盖canonical根/子路径，未穷尽lexical alias或deleted根目录；总FD从warmup后95增至110，不作一般无泄漏结论。
- [x] 主 agent 对原N3 PID2413追加独立只读idle观察：三次均112/112 FD可读，双alias、deleted根/子项及准确父目录匹配为0。此观察不追溯证明先前每轮的全部FD目标。
- [ ] G/L仅已构建，尚未执行；N包和自启5558按要求保留待续，清理未完成。
- [ ] 无真实KeyStore、加密/MAC、floor、WAL、OS投递/claim、Session或Host业务授权结论。fixture由探针显式创建和重置；阶段间force-stop发生在完整结果之后，不是IO中断电恢复。

验收脚本：[独立核验与归档](../../artifacts/c05-root-appuid-n-r1-acceptance.py)。冻结报告另列原始FD限制和清理pending，不把未执行项计入通过。
