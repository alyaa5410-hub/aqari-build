import { useCallback, useEffect, useState } from "react";
import { getDataService } from "./dataService";
import { notifyAlert } from "./dialogs";
import { useRouter } from "expo-router";

/** حالة المفضلة + تبديلها مع معالجة فشل ظاهرة — كانت قلوب البحث وصفحة
 * المكتب مرسومة بلا handler فلا تفعل شيئًا. */
export function useFavorites() {
  const svc = getDataService();
  const router = useRouter();
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    svc
      .listFavoriteListingIds(svc.currentUserId)
      .then((favs) => {
        if (alive) setFavoriteIds(new Set(favs));
      })
      .catch(() => {
        // فشل جلب المفضلة لا يكسر الشاشة؛ القلب يبقى غير مفعّل حتى نجاح.
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleFavorite = useCallback(
    async (listingId: string) => {
      if (!svc.currentUserId) { router.push("/auth/sign-in"); return; }
      try {
        const nowFavorited = await svc.toggleFavorite(svc.currentUserId, listingId);
        setFavoriteIds((prev) => {
          const next = new Set(prev);
          if (nowFavorited) next.add(listingId);
          else next.delete(listingId);
          return next;
        });
      } catch (e) {
        notifyAlert("المفضلة", e instanceof Error ? e.message : "تعذّر تحديث المفضلة.");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return { favoriteIds, toggleFavorite };
}
