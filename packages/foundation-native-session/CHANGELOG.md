# Changelog

## 开发中（未发布）

- Android/iOS 增加同一 Session authority／Network owner 下的受控 Release 文件、签名下载接收、同步脚本执行和真实关闭排空；宿主只配置策略与平台 evaluator，不借用 Debug 授权。
- 新增原生只读 Source2 凭据验证协议。锁外验证真实后端，回锁后重查原密文、完整 fence 和凭据，再写入现有 P/R/FINAL 链的类型化来源证明；无 provider 时保留旧数据并拒绝迁入。
- 保留原中断事务身份与密钥；补齐首次恢复回执、业务 WAL 发布预算和 RN 模块注册。历史未知来源与真实后端／端上资格仍按文档区分。

## 0.1.0-next.1

Fix Harmony file-lock contention retry for both documented contention codes and guarantee descriptor closure when unlock fails. Preserve storage, key, AAD and protected floor formats. Added failure-path regression coverage. Exclude compiler-generated Harmony BuildProfile from the source publication boundary.

## 0.1.0-next.0

- Extract the complete Android/iOS Session owners into an independently consumable Gradle library and Pod, preserving persistent formats and restricted native HTTP/Debug services.
- Add Harmony native Session protocol 2 with authenticated Boot gate, HUKS-sealed persistence, WAL recovery, protected sequence/hash floor, durable receipts and fenced native service access.
- Publish explicit native source/API boundaries and host initialization contracts. Keep unsupported candidate/schema3 business behavior closed.
- Build integration is included; tests, devices and same-install upgrade acceptance were deferred by user instruction.
