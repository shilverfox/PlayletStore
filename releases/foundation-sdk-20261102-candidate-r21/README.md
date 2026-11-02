# Foundation SDK R21 candidate

系统验收尚未完成的候选包；存在已记录的重载及 OTA 失败，不作为生产验收通过版。

下载同目录 `foundation-sdk-20261102-candidate-r21.tgz`，先核对 `SHA256SUMS`，再按归档内 README 与 BOM 接入。完整性、源码提交和资格快照摘要见 `release.json`。后续测试结果可单独关联此固定归档摘要；本地封存不代表已部署包源或远端发布。

后续限定验证：[Android A Debug 通过声明](android-a-debug-attestation.json)，仅补充实际扫码、渲染和持久模块指针健康；归档与封存时资格快照保持原字节，整体资格仍未完成。

[Android公开退出及RN重载通过声明](android-reload-attestation.json)补充同进程恢复和实际清理结果，仍不包含B取消／恢复或整体资格。
