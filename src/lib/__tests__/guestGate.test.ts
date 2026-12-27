import { isPublicRoute, safeReturnTo } from "../guestGate";
describe("guestGate", () => {
  it("يسمح بالتصفح العام الضيق فقط", () => {
    expect(isPublicRoute(["(tabs)", "index"])).toBe(true);
    expect(isPublicRoute(["(tabs)", "search"])).toBe(true);
    expect(isPublicRoute(["listing", "[id]"])).toBe(true);
    expect(isPublicRoute(["browse-map"])).toBe(true);
    expect(isPublicRoute(["onboarding"])).toBe(true);
    expect(isPublicRoute(["auth", "sign-in"])).toBe(true);
  });
  it("يغلق المكاتب والمحامين والدليل والقانوني للزائر", () => {
    for (const s of [["offices"],["office","[officeId]"],["lawyers"],["lawyer","[id]"],["deal-guide"],["legal"],["legal","terms"]])
      expect(isPublicRoute(s)).toBe(false);
  });
  it("يحمي الصفقة والمحادثة والنشر ومسارات listing العميقة", () => {
    for (const s of [["chat","[id]"],["offer","[id]"],["deal","[id]"],["contract","[id]"],["add-listing"],["my-listings"],["deals"],["notifications"],["request-property"],["(tabs)","favorites"],["(tabs)","profile"],["listing","documents"],["listing","[id]","documents"],["listing","[id]","documents","x"],["listing"],["admin"],["lawyer","dashboard"],["browse-map","extra"]])
      expect(isPublicRoute(s)).toBe(false);
  });
  it("عودة آمنة فقط", () => {
    expect(safeReturnTo("/listing/abc-123")).toBe("/listing/abc-123");
    expect(safeReturnTo("https://evil.example")).toBe("/(tabs)");
    expect(safeReturnTo("//evil")).toBe("/(tabs)");
    expect(safeReturnTo(undefined)).toBe("/(tabs)");
  });
});
