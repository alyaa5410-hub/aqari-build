import {
  classifyAccountSetupRow,
  resolveAccountSetupRoute,
  type AccountSetupGateInput,
} from "../accountSetupGate";

const base: AccountSetupGateInput = {
  hasSession: true,
  status: "loading",
  statusUserId: "u1",
  currentUserId: "u1",
  inPreAuthGroup: true,
  onAccountSetupScreen: false,
  onRecoveryScreen: false,
  onWitnessRoute: false,
};

describe("classifyAccountSetupRow — الخطأ والفراغ ليسا نقصًا", () => {
  test("مؤكد فعلًا = complete", () => {
    expect(classifyAccountSetupRow({ account_type_confirmed: true }, null)).toBe("complete");
  });
  test("صف موجود وغير مؤكد = incomplete", () => {
    expect(classifyAccountSetupRow({ account_type_confirmed: false }, null)).toBe("incomplete");
    expect(classifyAccountSetupRow({ account_type_confirmed: null }, null)).toBe("incomplete");
  });
  test("خطأ قاعدة = unknown لا incomplete", () => {
    expect(classifyAccountSetupRow(null, { message: "boom" })).toBe("unknown");
    expect(
      classifyAccountSetupRow({ account_type_confirmed: false }, { message: "boom" }),
    ).toBe("unknown");
  });
  test("لا صف (فراغ) = unknown لا incomplete", () => {
    expect(classifyAccountSetupRow(null, null)).toBe("unknown");
    expect(classifyAccountSetupRow(undefined, null)).toBe("unknown");
  });
});

describe("resolveAccountSetupRoute — بوابة إكمال البيانات", () => {
  test("جهاز جديد وبطء الشبكة: أثناء التحميل لا تحويل للبطاقة أبدًا", () => {
    expect(resolveAccountSetupRoute({ ...base, status: "loading" })).toBeNull();
    expect(
      resolveAccountSetupRoute({
        ...base,
        status: "loading",
        inPreAuthGroup: false,
        onAccountSetupScreen: false,
      }),
    ).toBeNull();
  });

  test("مكتمل بعد الدخول: من شاشة الدخول إلى الرئيسية دون بطاقة", () => {
    expect(resolveAccountSetupRoute({ ...base, status: "complete" })).toBe("/(tabs)");
  });

  test("مكتمل وجد نفسه على البطاقة: يخرج للرئيسية (لا علقة)", () => {
    expect(
      resolveAccountSetupRoute({
        ...base,
        status: "complete",
        inPreAuthGroup: false,
        onAccountSetupScreen: true,
      }),
    ).toBe("/(tabs)");
  });

  test("ناقص فعلًا: إلى البطاقة، ويبقى عليها دون حلقة", () => {
    expect(resolveAccountSetupRoute({ ...base, status: "incomplete" })).toBe("/account-setup");
    expect(
      resolveAccountSetupRoute({
        ...base,
        status: "incomplete",
        inPreAuthGroup: false,
        onAccountSetupScreen: true,
      }),
    ).toBeNull();
  });

  test("بعد حفظ الناقص واكتماله: من البطاقة إلى الرئيسية دون حلقة", () => {
    const onCard = { ...base, inPreAuthGroup: false, onAccountSetupScreen: true };
    expect(resolveAccountSetupRoute({ ...onCard, status: "incomplete" })).toBeNull();
    expect(resolveAccountSetupRoute({ ...onCard, status: "complete" })).toBe("/(tabs)");
    // وصل الرئيسية مكتملًا: لا إعادة للبطاقة
    expect(
      resolveAccountSetupRoute({
        ...base,
        status: "complete",
        inPreAuthGroup: false,
        onAccountSetupScreen: false,
      }),
    ).toBeNull();
  });

  test("تعذّر التحقق (unknown): لا بطاقة، ومن البطاقة إلى الرئيسية", () => {
    expect(resolveAccountSetupRoute({ ...base, status: "unknown" })).toBe("/(tabs)");
    expect(
      resolveAccountSetupRoute({
        ...base,
        status: "unknown",
        inPreAuthGroup: false,
        onAccountSetupScreen: true,
      }),
    ).toBe("/(tabs)");
  });

  test("جواب مستخدم سابق لا يقرر مسار الحالي (تبديل حساب)", () => {
    expect(
      resolveAccountSetupRoute({ ...base, status: "incomplete", statusUserId: "old" }),
    ).toBeNull();
    expect(
      resolveAccountSetupRoute({ ...base, status: "complete", statusUserId: "old" }),
    ).toBeNull();
  });

  test("لا جلسة / شاهد / استرداد: البوابة لا تتدخل", () => {
    expect(
      resolveAccountSetupRoute({ ...base, status: "incomplete", hasSession: false }),
    ).toBeNull();
    expect(
      resolveAccountSetupRoute({ ...base, status: "incomplete", onWitnessRoute: true }),
    ).toBeNull();
    expect(
      resolveAccountSetupRoute({ ...base, status: "incomplete", onRecoveryScreen: true }),
    ).toBeNull();
  });
});
