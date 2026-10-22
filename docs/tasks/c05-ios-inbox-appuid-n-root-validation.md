# C05 iOS Files：UIKit模拟器N阶段独立验收

后续补充：准确核对安装四文件身份后卸载owned N包，原App/data路径均消失，唯一新E4BC已shutdown并保留，见[Root清理报告](../../artifacts/p1-c05-root-ios-appuid-n-cleanup-r1-validation.json)。下方pending为原N冻结时状态，原归档不改。

- [x] 主 agent 逐字节复核候选123文件归档、三个完整生产文件与Root SHA一致；独立strict/deep签名、Info.plist和实际安装四文件bytes核验。真正运行版本为sign-r4普通ad-hoc，无受限entitlement；旧strict可过但AMFI拒启动的失败包保留。
- [x] N0–N3四个不同PID的原始JSON、driver、四截图目视与真实容器四份原bytes一致。默认当前App工厂实际运行；N0缺根不创建，之后由probe显式建synthetic材料，N1准确发布/sync/清理，N2新PID冷复读原bytes/inode，N3循环与容量边界通过。
- [x] 200正常+200callback异常的400份完整公开FD扫描，实际范围0..2559，已知root/parent/lock/data均0；F_GETPATH失败0，总FD6→5，完整变化保留。alias/deleted算法支持不等于已运行对抗fixture。
- [x] 主 agent明确1293是含fixture/循环的assertion调用次数，仅计四阶段和400迭代；Simulator euid501/gid20等于宿主用户，不是物理iPhone隔离保证或Android独立App UID证明。
- [ ] ACTIVE单leaf max/+1、四槽合计4MiB/+1实际覆盖；其它三个槽单项+1、available精确余量、真实OS错误、I-G/I-L及真机未执行。
- [ ] 最终特意保留4194305B的quota+1 blocked现场；App及唯一新模拟器尚未清理。无Keychain、AEAD/MAC/floor/WAL/OS投递/Session/Host授权。

详见[实际结果文档](c05-ios-inbox-appuid-n-results-r1.md)，冻结与现场比对由[Root独立脚本](../../artifacts/c05-root-ios-appuid-n-r1-acceptance.py)执行。
