/**
 * localStore.ts — طبقة تخزين محلية رقيقة فوق AsyncStorage.
 *
 * في بيئة Jest (Node) لا يتوفر `window` الذي تستدعيه الحزمة، فكان أي استدعاء
 * لـ AsyncStorage سيرمي "window is not defined". الحل: تجربة AsyncStorage
 * أولًا، ونردّ تلقائيًا إلى خريطة ذاكرة (module-level) عند فشل الاستدعاء،
 * فتعمل الاختبارات بلا مدراء مسبقين ويعمل الجهاز/الويب بالحزمة الحقيقية.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

const memoryFallback: Record<string, string> = {};

export async function localGet(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return memoryFallback[key] ?? null;
  }
}

export async function localSet(key: string, value: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key, value);
  } catch {
    memoryFallback[key] = value;
  }
}
export async function localRemove(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch {
    delete memoryFallback[key];
  }
}
