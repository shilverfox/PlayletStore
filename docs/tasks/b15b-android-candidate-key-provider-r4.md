# Android candidate key provider r4 trusted OS base

接续已接受r3，仅修复真实Android no_backup为0771而此前OS-base条件仅0700的兼容阻断；既有 latch/KeyInfo/proof/possession/action scope 和wire不变。r3 source/test/doc/manifest保留，新修订不覆盖既有档案。

`FoundationCandidateTrustedOsBaseV1` 位于provider同一Kotlin文件，由真实provider及Boot/Session gate复用。构造只接受Context，从applicationContext.noBackupFilesDir取实际OS base；不存在caller-path许可。校验directory、owner==Os.getuid、精确0700或0771（拒specialbits）；0771须gid==Os.getgid。capture同时校验原native路径和canonical路径的dev/ino/uid/gid/fullmode。provider锁操作前后（含异常）及Gate每个动作前后复核同一identity，目录同名替换/元数据变化失败。其私有provider目录与Sessionroot保持0700、私有文件0600；没有给任意目录放宽0771。

AOSP ContextImpl 原始实现：https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/app/ContextImpl.java 。Root另做真实API34普通App UID Context元数据probe，mode0771、owner/process uid/gid10141；证据`artifacts/p1-batch15b-root-android-context-probe/result.json`。probe仅读取元数据，不声称执行本predicate。

实际测试：原79个native provider模型加11个pure metadata/identity例，共90；SDK编译实际getgid/st_gid adapter；两个独立JVM FileChannel锁竞争。11例覆盖0700、0771+multiuser、wronggid/uid、worldwrite、其它mode、specialbits、symlink/file、同名inode替换、dev/gid/fullmode变化和稳定identity。KeyStore/KeyInfo仍host模型，真实JCA和JVM OS lock；未执行新AndroidLock on-device，不把元数据probe、SDK或pure predicate当作实际Os race/普通App完整入主证明。

```sh
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_TESTS=1 \
FOUNDATION_ANDROID_CANDIDATE_KEY_PROVIDER_EVIDENCE_DIR=artifacts/p1-batch15b-android-candidate-key-provider-r4 \
/Users/lee/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node --test \
 packages/foundation-native-debug/android-candidate-key-provider.test.mjs
```

新Boot/Session gate默认关闭、schema3业务仍Unavailable；FINAL/proof/source全链真实性与发行降级门禁的边界按对应单独文档，不由本OS base修订授capready。
