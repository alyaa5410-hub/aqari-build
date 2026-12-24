import type { AppNotification } from "./types";

/**
 * ترجمة إشعارات الخادم القادمة كبيانات (تُنشأ في SQL القوالب العربية الثابتة).
 * تعالج العيب الوحيد في نظام الترجمة: نصوص الإشعارات كانت تُعرض خامًا بغضّ
 * النظر عن لغة الواجهة. هنا نتعرّف على القوالب الشائعة (تُطابق نصها العربي)
 * ونُرجع مفتاح i18n + متغيرات للعرض عبر useT. لا نغيّر المخزّن (تُقرأ القِيَم
 * كما وصلت)، ونترك النصوص الحرة للمستخدم/الأدمن (رسالة التحذير، سبب الإغلاق،
 * عنوان الإعلان) خامًا — نفس سياسة رسائل المحادثة، لا مضمون تحوَّل آليًا.
 */

const arKey = (title: string, body: string) =>
  resolveServerNotification(title, body);

/** تسوية فراغات القوالب (يحتوي SQL أحيانًا على أسطر جديدة داخل النص). */
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

export interface ServerNotificationResolved {
  titleKey: string;
  bodyKey?: string;
  vars?: Record<string, string>;
}

/**
 * مطابقة قالب خادمي معروف. تُرجع null إذا كان الإشعار نصًّا حرًّا (مستخدم/
 * أدمن) أو قالبًا غير معروف — فيبقى كما هو خامًا.
 */
export function resolveServerNotification(
  title: string,
  body: string
): ServerNotificationResolved | null {
  const t = norm(title);
  const b = norm(body);

  if (t === "تحذير من إدارة المنصة") {
    return { titleKey: "notifications.tpl.warningTitle" };
  }

  if (t === "تحديث درجة الثقة" || t === "تحديث درج الثقة") {
    const m = b.match(/عدّلت إدارة المنصة درج(?:ة)? الثقة في حسابك إلى (\d+)\/100\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.trustTitle",
      bodyKey: "notifications.tpl.trustBody",
      vars: { score: m[1] },
    };
  }

  if (t === "تم تفعيل رخصة الوساطة") {
    return {
      titleKey: "notifications.tpl.brokerAllowTitle",
      bodyKey: "notifications.tpl.brokerAllowBody",
    };
  }

  if (t === "انتهى اعتماد رخصة الوساطة") {
    return {
      titleKey: "notifications.tpl.brokerRevokeTitle",
      bodyKey: "notifications.tpl.brokerRevokeBody",
    };
  }

  if (t === "سحب صفة المحامي الموثق") {
    return {
      titleKey: "notifications.tpl.lawyerRevokeTitle",
      bodyKey: "notifications.tpl.lawyerRevokeBody",
    };
  }

  if (t === "أُغلق إعلانك") {
    const m = b.match(/أغلقت إدارة المنصة إعلان "([^"]*)"(?: \(([^)]*)\))?\./);
    if (!m) return null;
    const vars: Record<string, string> = { title: m[1] };
    if (m[2] !== undefined) vars.reason = m[2];
    return {
      titleKey: "notifications.tpl.listingClosedTitle",
      bodyKey: vars.reason ? "notifications.tpl.listingClosedBodyReason" : "notifications.tpl.listingClosedBody",
      vars,
    };
  }

  if (t === "أُخفي مكتبك مؤقتًا") {
    return {
      titleKey: "notifications.tpl.officeHiddenTitle",
      bodyKey: "notifications.tpl.officeHiddenBody",
    };
  }

  if (t === "عاد مكتبك للظهور") {
    return {
      titleKey: "notifications.tpl.officeShownTitle",
      bodyKey: "notifications.tpl.officeShownBody",
    };
  }

  if (t === "تم حظر حسابك") {
    return {
      titleKey: "notifications.tpl.moderateBannedTitle",
      bodyKey: "notifications.tpl.moderateBannedBody",
    };
  }

  if (t === "تم تعليق حسابك") {
    return {
      titleKey: "notifications.tpl.moderateSuspendedTitle",
      bodyKey: "notifications.tpl.moderateSuspendedBody",
    };
  }

  if (t === "تمت استعادة حسابك") {
    return {
      titleKey: "notifications.tpl.restoredTitle",
      bodyKey: "notifications.tpl.restoredBody",
    };
  }

  if (t === "أهلاً بك في سوق العقار الموحد") {
    return {
      titleKey: "notifications.tpl.welcomeTitle",
      bodyKey: "notifications.tpl.welcomeBody",
    };
  }

  if (t === "أعرب مشترٍ عن اهتمام بعقارك") {
    const m = b.match(/أبدى مشترٍ اهتمامًا بعقار «([^»]+)» وبدأ محادثة معك\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.interestTitle",
      bodyKey: "notifications.tpl.interestBody",
      vars: { title: m[1] },
    };
  }

  if (t === "طلب معاينة على عقارك") {
    const m = b.match(/طلب طرف معاينة عقار «([^»]+)»\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.viewingTitle",
      bodyKey: "notifications.tpl.viewingBody",
      vars: { title: m[1] },
    };
  }

  if (t === "عرض جديد وصل") {
    const m = b.match(/عرضٌ بقيمة (.+?) على عقار «([^»]+)»\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.offerNewTitle",
      bodyKey: "notifications.tpl.offerNewBody",
      vars: { amount: m[1], title: m[2] },
    };
  }

  if (t === "تم رفض عرضك") {
    const m = b.match(/رفض المالك عرضك على عقار «([^»]+)»\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.offerRejectedTitle",
      bodyKey: "notifications.tpl.offerRejectedBody",
      vars: { title: m[1] },
    };
  }

  if (t === "قُبل عرضك") {
    const m = b.match(/قبل المالك عرضك على عقار «([^»]+)»\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.offerAcceptedTitle",
      bodyKey: "notifications.tpl.offerAcceptedBody",
      vars: { title: m[1] },
    };
  }

  if (t === "دُفع العربون") {
    const m = b.match(/دُفع العربون لعقار «([^»]+)»/);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.depositTitle",
      bodyKey: "notifications.tpl.depositBody",
      vars: { title: m[1] },
    };
  }

  if (t === "تم توليد العقد") {
    const m = b.match(/أُنجزت حزمة العقد الرسمي لعقار «([^»]+)»\./);
    if (!m) return null;
    return {
      titleKey: "notifications.tpl.contractTitle",
      bodyKey: "notifications.tpl.contractBody",
      vars: { title: m[1] },
    };
  }

  // ---- إشعارات الأدمن (20261014_admin_approval_notifications.sql) ----
  // عناوين ثابتة ترسلها fn_notify_platform_admins عند كل إدراج في طوابير
  // الاعتماد. مطابقة بالنص الكامل: أي اختلاف في الصياغة يُسقطها إلى raw،
  // وهو أفضل من عرض عنوان خاطئ على قسم خاطئ.

  // مطابقة بالنصين معاً (عنوان وجسم)، بخلاف القوالب أعلاه التي تُطابق
  // بالعنوان وحده. السبب هنا الخصوصية تحديداً: لو اكتُشف يوماً أن جسم إشعار
  // طلب اعتماد يحمل تفصيلاً شخصياً، نفضّل عرضه خاماً على شاشة الأدمن مع
  // وعي بالخطر، لا أن نترجمه ونخفيه خلف قالب «نوع الطلب فقط».
  const adminTemplate = (
    body: string,
    suffix: string
  ): ServerNotificationResolved => ({
    titleKey: `notifications.tpl.${suffix}Title`,
    bodyKey: `notifications.tpl.${suffix}Body`,
  });

  if (t === "طلب توثيق محامٍ بانتظار الاعتماد") {
    return b === "هناك طلب توثيق جديد في تبويب المحامين يحتاج مراجعتك."
      ? adminTemplate(b, "adminLawyer")
      : null;
  }

  if (t === "طلب تسجيل مكتب بانتظار الاعتماد") {
    return b === "هناك طلب تسجيل مكتب جديد في تبويب المكاتب يحتاج مراجعتك."
      ? adminTemplate(b, "adminOfficeReg")
      : null;
  }

  if (t === "طلب اشتراك مدفوع بانتظار الاعتماد") {
    return b === "هناك طلب اشتراك جديد في تبويب الاشتراكات يحتاج مراجعتك."
      ? adminTemplate(b, "adminPremium")
      : null;
  }

  if (t === "بلاغ جديد يحتاج مراجعة") {
    return b === "هناك بلاغ جديد في تبويب البلاغات يحتاج قرارك."
      ? adminTemplate(b, "adminFlag")
      : null;
  }

  if (t === "نزاع إلغاء صفقة يحتاج حكمك") {
    return b ===
      "رُفض طلب الإلغاء وأصبحت الصفقة متنازعاً عليها — يندرج تحت صلاحية المدقق المالي."
      ? adminTemplate(b, "adminDispute")
      : null;
  }

  return null;
}

/** ترميز الإشعار النهائي للعرض: يُرجع نص العرض بحسب اللغة عبر t(). */
export function formatServerNotification(
  n: AppNotification,
  t: (key: string, vars?: Record<string, string | number>) => string
): { title: string; body: string } {
  const resolved = arKey(n.title, n.body);
  if (!resolved) return { title: n.title, body: n.body };
  return {
    title: t(resolved.titleKey, resolved.vars),
    body: resolved.bodyKey
      ? t(resolved.bodyKey, resolved.vars)
      : n.body,
  };
}
