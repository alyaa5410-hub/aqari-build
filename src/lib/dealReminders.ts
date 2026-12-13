// تذكيرات مبنية على المهل الحقيقية الوحيدة الموجودة فعلًا:
//   1) مهلة ردّ المحامي المعيّن (lawyer_assignments.expires_at).
//   2) مهلة دعوة الشاهد (deal_witnesses.invite_expires ← DealWitness.expiresAt).
// لا مهل جديدة تُضاف هنا — أي حالة بلا طابع زمني لا تُصنَّف متأخرة.
import type { LawyerAssignment, DealWitness } from "./types";

export interface ReminderCheck {
  lawyerOverdue: boolean;
  witnessesOverdue: DealWitness[];
  nextLawyerExpiresAt: string | null;
  now: string;
}

const isPast = (at: string | null | undefined, now: string): boolean => {
  if (!at) return false;
  const a = new Date(at).getTime();
  const n = new Date(now).getTime();
  if (Number.isNaN(a) || Number.isNaN(n)) return false;
  return a <= n;
};

export function checkRealReminders(params: {
  assignment?: LawyerAssignment | null;
  witnesses?: DealWitness[];
  now: string;
}): ReminderCheck {
  const { assignment, witnesses = [], now } = params;
  const laOverdue = assignment?.status === "pending" && isPast(assignment.expiresAt, now);
  const wOverdue = witnesses.filter(
    (w) => (w.status === "invited" || w.status === "identified") && isPast(w.expiresAt, now)
  );
  const nextExp = assignment?.status === "pending" ? assignment.expiresAt ?? null : null;
  return { lawyerOverdue: laOverdue, witnessesOverdue: wOverdue, nextLawyerExpiresAt: nextExp, now };
}
