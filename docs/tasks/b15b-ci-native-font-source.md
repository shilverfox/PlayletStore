# B15b 原生字体源码摘要补强

鸿蒙字体位于原生 `rawfile/fonts`。原 CI 源码摘要排除整个 rawfile（其中大部分是构建生成的 bundle/图片），会遗漏这里手工维护的字体和许可证副本。本片将 rawfile/fonts 纳入摘要，生成的 bundle/assets 仍由构建产物身份管理。

摘要读取先检查 rawfile 和 fonts 路径，拒绝父目录、字体成员或断链符号链接，避免跟随到 checkout 外部。现有缓存回执继续使用 sourceDigest 比较；字体或许可证变化会产生不同摘要。

- [x] 实际临时目录验证字体、许可证修改/删除均改变摘要；生成的 bundle/图片变化不改变源码摘要。
- [x] 符号链接、断链和 rawfile 父目录替换反例通过。
- [x] 本轮38/38、0 skip：新源码摘要2项，现有CI26项及统一调度10项。
- [ ] 完整当前本地 CI validate 待原生源码冻结后执行；本片没有部署自托管 runner 或发布产品。

证据：`artifacts/p1-batch15b-root-ci-font-source-r1-validation.json`。历史 CI IPA/注册报告及归档保留，不用旧哈希证明本片输入。
