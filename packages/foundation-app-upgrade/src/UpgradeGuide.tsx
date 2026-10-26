import React, { useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import type { UpgradeController } from "./index.ts";

/** Guidance only. Host must consult admission before download/import/mount; recovery is supplied by the host. */
export function UpgradeGuide({
  client,
  onRecovery,
}: {
  client: UpgradeController;
  onRecovery: () => void;
}) {
  const state = useSyncExternalStore(
    client.subscribe,
    client.snapshot,
    client.snapshot,
  );
  if (!state.promptVisible && state.action !== "opening") return null;
  const opening = state.action === "opening";
  return (
    <View
      accessibilityLabel="宿主升级引导"
      style={{ backgroundColor: "white", padding: 16, gap: 12 }}
    >
      <Text style={{ color: "black", fontSize: 20 }}>
        {state.phase === "mandatory"
          ? "需要升级应用"
          : state.phase === "optional"
            ? "有可用的新版本"
            : "升级策略暂不可用"}
      </Text>
      {state.policy && (
        <Text style={{ color: "black" }}>
          最低版本 {state.policy.minimumVersion}（{state.policy.minimumBuild}
          ），建议版本 {state.policy.recommendedVersion}（
          {state.policy.recommendedBuild}）。{state.reason}
        </Text>
      )}
      {state.phase === "unavailable" && (
        <Text style={{ color: "black" }}>
          暂不能验证当前宿主兼容性。请重试或进入内置恢复入口。
        </Text>
      )}
      {state.action === "opened" && (
        <Text style={{ color: "black" }}>
          系统已接受打开请求。安装并重新启动新版应用后再检查。
        </Text>
      )}
      {state.action === "unsupported" && (
        <Text style={{ color: "black" }}>
          当前宿主尚未提供打开发行渠道的原生能力。
        </Text>
      )}
      {state.errorCode && (
        <Text accessibilityLabel="升级错误" style={{ color: "black" }}>
          {state.errorCode === "upgrade-refresh-unavailable"
            ? state.phase === "optional"
              ? "暂时无法检查新版本，可继续使用当前版本。"
              : "暂时无法检查更新，当前升级要求仍然有效。"
            : state.errorCode === "upgrade-opening-cancelled"
              ? "已取消打开请求，可重试或进入恢复入口。"
              : "暂时无法完成操作，请重试或进入恢复入口。"}
        </Text>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {state.target && (
          <Pressable
            accessibilityRole="button"
            style={{
              minHeight: 44,
              maxWidth: "100%",
              justifyContent: "center",
              paddingHorizontal: 4,
            }}
            disabled={opening}
            onPress={() => {
              void client.open().catch(() => {});
            }}
          >
            <Text style={{ color: "#1655a1" }}>
              {opening ? "正在请求打开…" : `打开${state.target.label}`}
            </Text>
          </Pressable>
        )}
        {opening && (
          <Pressable
            accessibilityRole="button"
            style={{
              minHeight: 44,
              maxWidth: "100%",
              justifyContent: "center",
              paddingHorizontal: 4,
            }}
            onPress={client.cancelOpening}
          >
            <Text style={{ color: "#1655a1" }}>取消打开请求</Text>
          </Pressable>
        )}
        {state.phase === "optional" && (
          <>
            <Pressable
              accessibilityRole="button"
              style={{
                minHeight: 44,
                maxWidth: "100%",
                justifyContent: "center",
                paddingHorizontal: 4,
              }}
              onPress={() => {
                try {
                  client.defer();
                } catch {}
              }}
            >
              <Text style={{ color: "#1655a1" }}>稍后提醒</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={{
                minHeight: 44,
                maxWidth: "100%",
                justifyContent: "center",
                paddingHorizontal: 4,
              }}
              onPress={() => {
                try {
                  client.dismiss();
                } catch {}
              }}
            >
              <Text style={{ color: "#1655a1" }}>本次暂不升级</Text>
            </Pressable>
          </>
        )}
        <Pressable
          accessibilityRole="button"
          style={{
            minHeight: 44,
            maxWidth: "100%",
            justifyContent: "center",
            paddingHorizontal: 4,
          }}
          disabled={opening}
          onPress={() => {
            void client.refresh().catch(() => {});
          }}
        >
          <Text style={{ color: "#1655a1" }}>重试检查</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={{
            minHeight: 44,
            maxWidth: "100%",
            justifyContent: "center",
            paddingHorizontal: 4,
          }}
          onPress={onRecovery}
        >
          <Text style={{ color: "#1655a1" }}>进入恢复入口</Text>
        </Pressable>
      </View>
    </View>
  );
}
