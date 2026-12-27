jest.mock("react-native-url-polyfill/auto", () => ({}));
jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {} }));
jest.mock("react-native", () => ({ Platform: { OS: "web" } }));
jest.mock("@supabase/supabase-js", () => ({ createClient: jest.fn(() => ({})) }));
import { LISTING_GUEST_COLUMNS, LISTING_PUBLIC_COLUMNS, listingColumnsForViewer, isRegisteredViewer } from "../dataService";
describe("guest listing columns", () => {
  it("لا deed_number في أي حمولة قراءة مباشرة", () => {
    expect(LISTING_PUBLIC_COLUMNS.split(",")).not.toContain("deed_number");
    expect(LISTING_GUEST_COLUMNS.split(",")).not.toContain("deed_number");
  });
  it("لا owner_id للزائر", () => {
    expect(LISTING_GUEST_COLUMNS.split(",")).not.toContain("owner_id");
    expect(LISTING_GUEST_COLUMNS.split(",")).not.toContain("exact_lat");
  });
  it("الحساب المجهول يُعامل كزائر لا كمسجل", () => {
    const anonCols = listingColumnsForViewer("00000000-0000-4000-8000-000000000001", true);
    expect(anonCols).toBe(LISTING_GUEST_COLUMNS);
    expect(anonCols.split(",")).not.toContain("owner_id");
    expect(isRegisteredViewer("00000000-0000-4000-8000-000000000001", true)).toBe(false);
    expect(isRegisteredViewer("", false)).toBe(false);
    expect(isRegisteredViewer("00000000-0000-4000-8000-000000000001", false)).toBe(true);
    expect(listingColumnsForViewer("00000000-0000-4000-8000-000000000001", false)).toBe(LISTING_PUBLIC_COLUMNS);
  });
  it("الخريطة للزائر بالموقع التقريبي فقط", () => {
    expect(LISTING_GUEST_COLUMNS.split(",")).toContain("approx_lat");
    expect(LISTING_GUEST_COLUMNS.split(",")).toContain("approx_lng");
    expect(LISTING_GUEST_COLUMNS.split(",")).not.toContain("exact_lng");
    expect(LISTING_PUBLIC_COLUMNS.split(",")).not.toContain("exact_lat");
  });
});
