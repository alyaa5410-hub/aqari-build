/**
 * imageProcessing.ts — تصغير/ضغط صور الإعلان قبل الرفع (المرحلة 5).
 * إعادة الترميز JPEG عبر expo-image-manipulator تُسقط بيانات EXIF
 * (بما فيها موقع GPS) من الملف المرفوع — خصوصية المعلن أولًا.
 * تُنتج نسختين: كبيرة (≤1600px) ومصغّرة (≤400px) للقوائم.
 * فشل المعالجة لا يمنع النشر: نرجع للمسار الأصلي كما كان قبل المرحلة.
 */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { planListingImageSizes } from "./offlineCore";

export interface ProcessedListingImage {
  largeUri: string;
  thumbUri: string | null;
}

function isRemote(uri: string): boolean {
  return /^https?:\/\//i.test(uri);
}

export async function processListingImage(uri: string): Promise<ProcessedListingImage> {
  if (!uri || isRemote(uri)) return { largeUri: uri, thumbUri: null };
  try {
    const probe = await ImageManipulator.manipulate(uri).renderAsync();
    const plan = planListingImageSizes(probe.width, probe.height);

    const largeCtx = ImageManipulator.manipulate(uri);
    if (plan.large.resizeWidth) largeCtx.resize({ width: plan.large.resizeWidth });
    const largeRef = await largeCtx.renderAsync();
    const large = await largeRef.saveAsync({
      compress: plan.large.quality,
      format: SaveFormat.JPEG,
    });

    let thumbUri: string | null = null;
    try {
      const thumbCtx = ImageManipulator.manipulate(uri);
      if (plan.thumb.resizeWidth) thumbCtx.resize({ width: plan.thumb.resizeWidth });
      const thumbRef = await thumbCtx.renderAsync();
      const thumb = await thumbRef.saveAsync({
        compress: plan.thumb.quality,
        format: SaveFormat.JPEG,
      });
      thumbUri = thumb.uri;
    } catch {
      thumbUri = null; // المصغّرة تحسين عرض؛ غيابها يرجع للأصل في القوائم.
    }
    return { largeUri: large.uri, thumbUri };
  } catch {
    return { largeUri: uri, thumbUri: null };
  }
}
