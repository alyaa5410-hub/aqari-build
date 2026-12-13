/**
 * network.ts — كشف حالة الشبكة (المرحلة 5) عبر NetInfo.
 * على الويب/المحاكاة قد لا تتوفر قراءة دقيقة: الحالة المجهولة تُعامل
 * «متصل» حتى لا نعلن انقطاعًا كاذبًا (isOnlineState في offlineCore).
 */
import { useEffect, useState } from "react";
import NetInfo from "@react-native-community/netinfo";
import { isOnlineState } from "./offlineCore";

export async function fetchIsOnline(): Promise<boolean> {
  try {
    return isOnlineState(await NetInfo.fetch());
  } catch {
    return true;
  }
}

export function useIsOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    let mounted = true;
    NetInfo.fetch()
      .then((s) => {
        if (mounted) setOnline(isOnlineState(s));
      })
      .catch(() => {});
    const unsub = NetInfo.addEventListener((s) => setOnline(isOnlineState(s)));
    return () => {
      mounted = false;
      unsub();
    };
  }, []);
  return online;
}

/** اشتراك بعودة الشبكة فقط (لتصريف صف الانتظار وإعادة الجلب). */
export function onNetworkBack(cb: () => void): () => void {
  let wasOnline = true;
  const unsub = NetInfo.addEventListener((s) => {
    const now = isOnlineState(s);
    if (now && !wasOnline) cb();
    wasOnline = now;
  });
  return unsub;
}
