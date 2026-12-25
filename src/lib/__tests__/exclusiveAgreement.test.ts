import {
  normalizeExcludedPartiesInput,
  isExcludedParty,
  computeEndDate,
  isWithinExclusivityWindow,
  isCommissionOwed,
  commissionAmount,
  isAgreementExpired,
} from "../exclusiveAgreement";

describe("normalizeExcludedPartiesInput", () => {
  test("يقسّم بالفاصلة الإنجليزية والعربية والسطر الجديد", () => {
    expect(normalizeExcludedPartiesInput("أحمد, محمد،سارة\nعلي")).toEqual([
      "أحمد",
      "محمد",
      "سارة",
      "علي",
    ]);
  });

  test("يزيل المسافات الزائدة والعناصر الفارغة", () => {
    expect(normalizeExcludedPartiesInput("  أحمد ,, , محمد  ")).toEqual(["أحمد", "محمد"]);
  });

  test("يزيل التكرار بدون حساسية لحالة الأحرف (للأسماء الإنجليزية)", () => {
    expect(normalizeExcludedPartiesInput("Ahmed, ahmed, AHMED")).toEqual(["Ahmed"]);
  });

  test("نص فارغ يعطي مصفوفة فارغة", () => {
    expect(normalizeExcludedPartiesInput("")).toEqual([]);
    expect(normalizeExcludedPartiesInput("   ")).toEqual([]);
  });
});

describe("isExcludedParty", () => {
  const excluded = ["أحمد محمد", "Sara Ali"];

  test("مطابقة تامة", () => {
    expect(isExcludedParty("أحمد محمد", excluded)).toBe(true);
  });

  test("مطابقة بغض النظر عن حالة الأحرف والمسافات الطرفية", () => {
    expect(isExcludedParty("  sara ali  ", excluded)).toBe(true);
  });

  test("طرف غير موجود في القائمة", () => {
    expect(isExcludedParty("خالد", excluded)).toBe(false);
  });

  test("اسم فارغ ليس مستثنى أبدًا", () => {
    expect(isExcludedParty("", excluded)).toBe(false);
  });
});

describe("computeEndDate", () => {
  test("يضيف عدد الأيام بشكل صحيح", () => {
    const end = computeEndDate("2026-01-01T00:00:00.000Z", 90);
    expect(end).toBe("2026-04-01T00:00:00.000Z");
  });

  test("يرفض مدة صفر أو سالبة", () => {
    expect(() => computeEndDate("2026-01-01T00:00:00.000Z", 0)).toThrow();
    expect(() => computeEndDate("2026-01-01T00:00:00.000Z", -5)).toThrow();
  });

  test("يرفض تاريخ بداية غير صالح", () => {
    expect(() => computeEndDate("ليس-تاريخًا", 90)).toThrow();
  });
});

describe("isWithinExclusivityWindow", () => {
  const agreement = { startDate: "2026-01-01T00:00:00.000Z", endDate: "2026-04-01T00:00:00.000Z" };

  test("تاريخ داخل الفترة", () => {
    expect(isWithinExclusivityWindow(agreement, "2026-02-15T00:00:00.000Z")).toBe(true);
  });

  test("طرفا الفترة يُعتبران داخلها (شامل)", () => {
    expect(isWithinExclusivityWindow(agreement, agreement.startDate)).toBe(true);
    expect(isWithinExclusivityWindow(agreement, agreement.endDate)).toBe(true);
  });

  test("تاريخ قبل البداية", () => {
    expect(isWithinExclusivityWindow(agreement, "2025-12-31T23:59:59.000Z")).toBe(false);
  });

  test("تاريخ بعد النهاية", () => {
    expect(isWithinExclusivityWindow(agreement, "2026-04-01T00:00:00.001Z")).toBe(false);
  });
});

describe("isCommissionOwed — المنطق الكامل للعقد الحصري", () => {
  const agreement = {
    startDate: "2026-01-01T00:00:00.000Z",
    endDate: "2026-04-01T00:00:00.000Z",
    excludedParties: ["أحمد محمد"],
  };

  test("بيع داخل الفترة لمشترٍ غير مستثنى: العمولة مستحقة", () => {
    expect(isCommissionOwed(agreement, "2026-02-01T00:00:00.000Z", "خالد إبراهيم")).toBe(true);
  });

  test("بيع داخل الفترة لمشترٍ مستثنى: العمولة غير مستحقة", () => {
    expect(isCommissionOwed(agreement, "2026-02-01T00:00:00.000Z", "أحمد محمد")).toBe(false);
  });

  test("بيع خارج الفترة: العمولة غير مستحقة حتى لو المشتري غير مستثنى", () => {
    expect(isCommissionOwed(agreement, "2026-05-01T00:00:00.000Z", "خالد إبراهيم")).toBe(false);
  });

  test("مطابقة الاستثناء غير حساسة لحالة الأحرف/المسافات", () => {
    expect(isCommissionOwed(agreement, "2026-02-01T00:00:00.000Z", "  احمد محمد  ".replace("احمد", "أحمد"))).toBe(false);
  });
});

describe("commissionAmount", () => {
  test("حساب صحيح لنسبة عادية", () => {
    expect(commissionAmount(450000, 2.5)).toBe(11250);
  });

  test("تقريب صحيح لأقرب سنت لتفادي أخطاء الفاصلة العائمة", () => {
    expect(commissionAmount(100000, 2.5)).toBe(2500);
    expect(commissionAmount(33333, 3)).toBe(999.99);
  });

  test("يرفض سعرًا غير موجب", () => {
    expect(() => commissionAmount(0, 2.5)).toThrow();
    expect(() => commissionAmount(-100, 2.5)).toThrow();
    expect(() => commissionAmount(NaN, 2.5)).toThrow();
    expect(() => commissionAmount(Infinity, 2.5)).toThrow();
  });

  test("يرفض نسبة عمولة خارج المدى 0-100", () => {
    expect(() => commissionAmount(100000, -1)).toThrow();
    expect(() => commissionAmount(100000, 101)).toThrow();
  });

  test("نسبة صفر تعطي عمولة صفر (يُسمح بها تقنيًا حتى لو غير منطقية عمليًا)", () => {
    expect(commissionAmount(100000, 0)).toBe(0);
  });
});

describe("isAgreementExpired — أساس ميزة منع الإعلانات الشبح", () => {
  test("تاريخ انتهاء في المستقبل: العقد لم ينتهِ بعد", () => {
    expect(isAgreementExpired("2099-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(false);
  });

  test("تاريخ انتهاء في الماضي: العقد منتهٍ", () => {
    expect(isAgreementExpired("2020-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(true);
  });

  test("اللحظة نفسها كتاريخ الانتهاء: لم ينتهِ بعد (شامل، بنفس منطق isWithinExclusivityWindow)", () => {
    expect(isAgreementExpired("2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(false);
  });

  test("تاريخ غير صالح: لا نُخفي الإعلان خطأً (نعيد false احترازيًا)", () => {
    expect(isAgreementExpired("ليس تاريخًا", "2026-01-01T00:00:00.000Z")).toBe(false);
  });
});
