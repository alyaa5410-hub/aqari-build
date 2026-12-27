import React, { useEffect, useState, useCallback, useMemo } from "react";
import { View, Text, StyleSheet, Pressable, ScrollView, TextInput, RefreshControl, ActivityIndicator, Modal, Image, Linking } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import QRCode from "react-native-qrcode-svg";
import { colors, spacing, typography, radius } from "../../../src/theme/tokens";
import { getDataService } from "../../../src/lib/dataService";
import type {
  BankAccountLite,
  BankAccountForDeal,
  BankAccountFullForDeal,
  Deal,
  DealApproval,
  DealApprovalRole,
  EscrowPayoutReceipt,
  FinancialDealLedgerRow,
  FinancialTransaction,
  FinancialTxnDirection,
  FinancialTxnKind,
  LawyerAssignment,
  Listing,
  PayoutPayee,
  PlatformBankAccount,
  PlatformStaffRole,
  Profile,
  PropertyVerification,
} from "../../../src/lib/types";
import { useT } from "../../../src/lib/i18n";
import { useIsArabic } from "../../../src/lib/language";
import { buildBankQrPayload } from "../../../src/lib/bankQr";
import { proofKindFromPath, type ProofKind } from "../../../src/lib/proofKind";
import { normalizeBankReference } from "../../../src/lib/payments";
import type { PayoutTransferConfirmation } from "../../../src/lib/types";
import { confirmAndRun, notifyAlert } from "../../../src/lib/dialogs";
import { humanErrorMessage } from "../../../src/components/humanError";
import { rentRequiredHeld, rentSecurityAmount } from "../../../src/lib/rentTerms";

const TXN_KIND_LABELS: Record<FinancialTxnKind, string> = {
  deposit: "admin.txnKind.deposit",
  purchase_price: "admin.txnKind.purchase_price",
  rent_security_deposit: "admin.txnKind.rent_security_deposit",
  rent_advance: "admin.txnKind.rent_advance",
  commission: "admin.txnKind.commission",
  lawyer_fee: "admin.txnKind.lawyer_fee",
  refund: "admin.txnKind.refund",
  correction: "admin.txnKind.correction",
};

const TXN_STATUS_LABELS: Record<FinancialTransaction["status"], string> = {
  pending: "admin.txnStatus.pending",
  proof_uploaded: "admin.txnStatus.proof_uploaded",
  under_verification: "admin.txnStatus.under_verification",
  verified: "admin.txnStatus.verified",
  approved_for_release: "admin.txnStatus.approved_for_release",
  released: "admin.txnStatus.released",
  rejected: "admin.txnStatus.rejected",
  expired: "admin.txnStatus.expired",
  cancelled: "admin.txnStatus.cancelled",
  refund_pending: "admin.txnStatus.refund_pending",
  refunded: "admin.txnStatus.refunded",
  // حالتان تاريخيتان قبل سياسة الاسترداد الدائم تُعرضان بمعنى صادق،
  // لا «تم التحقق» أبدًا (شرط مجلس 2026-12-23): المعلّقة بانتظار
  // الاسترداد، والمنفذة مصادرة تاريخية صريحة.
  forfeit_pending: "admin.txnStatus.forfeit_pending",
  forfeited: "admin.txnStatus.forfeited",
};

const ROLE_LABELS: Record<DealApprovalRole, string> = {
  buyer: "pays.roleBuyer",
  seller: "pays.roleSeller",
  lawyer: "pays.roleLawyer",
  admin: "admin.roleAdmin",
};

async function fileToBase64(uri: string): Promise<string> {
  if (uri.startsWith("data:")) {
    return uri.slice(uri.indexOf(",") + 1);
  }
  const response = await fetch(uri);
  const blob = await response.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
    };
    reader.onerror = () => reject(new Error("file_read_failed"));
    reader.readAsDataURL(blob);
  });
}

export default function DealPaymentsScreen() {
  const { dealId, from, conversationId } = useLocalSearchParams<{ dealId: string; from?: string; conversationId?: string }>();
  const router = useRouter();
  const svc = getDataService();
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);

  const [deal, setDeal] = useState<Deal | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<PlatformStaffRole[]>([]);
  const [lawyer, setLawyer] = useState<LawyerAssignment | null>(null);
  const [verification, setVerification] = useState<PropertyVerification | null>(null);
  const [platformBank, setPlatformBank] = useState<PlatformBankAccount | null>(null);
  const [txns, setTxns] = useState<FinancialTransaction[]>([]);
  const [ledger, setLedger] = useState<FinancialDealLedgerRow[]>([]);
  const [finError, setFinError] = useState<string | null>(null);
  const [approvalsById, setApprovalsById] = useState<Record<string, DealApproval[]>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [proofBusy, setProofBusy] = useState<string | null>(null);

  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<FinancialTxnKind>("deposit");
  const [purpose, setPurpose] = useState("");
  const [myBank, setMyBank] = useState<BankAccountLite[]>([]);
  const [dealBanks, setDealBanks] = useState<BankAccountForDeal[]>([]);
  const [dealBanksFull, setDealBanksFull] = useState<BankAccountFullForDeal[]>([]);
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeResolution, setDisputeResolution] = useState("");
  /** توقيع البائع المرسوم على إقراره لكل حركة — إلزامي قبل رفع الإيصال. */
  const [depositNote, setDepositNote] = useState<Record<string, string>>({});
  const [bankRefs, setBankRefs] = useState<Record<string, string>>({});
  const [proofUrls, setProofUrls] = useState<Record<string, string | null>>({});
  const [proofKinds, setProofKinds] = useState<Record<string, ProofKind>>({});
  const [openProof, setOpenProof] = useState<string | null>(null);
  const [payoutReceipts, setPayoutReceipts] = useState<EscrowPayoutReceipt[]>([]);
  const [signatures, setSignatures] = useState<{ role: string }[]>([]);
  const [payoutNote, setPayoutNote] = useState<Record<PayoutPayee, string>>({ seller: "", lawyer: "" });
  // SR-01: مرجع التحويل البنكي ومبلغه وعملته المؤكدة عند تسجيل التحويل،
  // وسبب نزاع الاستلام من المستلم.
  const [payoutBankRef, setPayoutBankRef] = useState<Record<PayoutPayee, string>>({ seller: "", lawyer: "" });
  const [payoutAmountConfirmed, setPayoutAmountConfirmed] = useState<Record<PayoutPayee, string>>({ seller: "", lawyer: "" });
  const [payoutCurrencyConfirmed, setPayoutCurrencyConfirmed] = useState<Partial<Record<PayoutPayee, string>>>({});
  const [payoutDisputeReason, setPayoutDisputeReason] = useState<Record<PayoutPayee, string>>({ seller: "", lawyer: "" });

  const myId = svc.currentUserId;
  const isBuyer = deal?.buyerId === myId;
  const isSeller = deal?.sellerId === myId;
  const isAdmin = Boolean(profile?.isAdmin);
  const roleSet = useMemo(() => new Set<string>([...(roles || []), ...(isAdmin ? ["admin" as string] : [])]), [roles, isAdmin]);
  const platformQrValue = useMemo(
    () => (platformBank ? buildBankQrPayload(platformBank) : ""),
    [platformBank]
  );
  const isOperator = isAdmin || roleSet.has("verifier");
  const dealType = deal?.dealType ?? "sale";
  const currency = listing?.currency ?? "SDG";
  const buyableKinds: FinancialTxnKind[] = dealType === "rent" ? ["rent_security_deposit", "rent_advance"] : ["deposit", "purchase_price"];
  useEffect(() => { if (!buyableKinds.includes(kind)) setKind(buyableKinds[0]); }, [dealType]); // eslint-disable-line react-hooks/exhaustive-deps
  const isAssignedLawyer = Boolean(lawyer && lawyer.status === "accepted" && lawyer.lawyerId === myId);
  const disputed = Boolean(deal && deal.disputeReason && !deal.disputeResolvedAt);
  // P1: لا يفتح المشتري الدفع قبل اعتماد توثيق العقار (مرآة fn_txn_create).
  const titleVerified = verification?.status === "verified";

  // العربون المحفوظ (بيع): اعتماد المشغّل لا يُقدّم المرحلة تلقائيًا — نقل المرحلة
  // إلى deposit_paid يملكه المشتري وحده (fn_guard_deal_stage: wrong_role)، وبلا
  // هذا الزر تبقى الصفقة واقفة عند offer_accepted رغم اعتماد العربون إلى الأبد.
  const depositHeld = useMemo(() => {
    // بيع: عربون موثّق؛ إيجار: تأمين موثّق بكامله (أو مقدم الشهر الأول إن
    // كان التأمين صفرًا) — مرآة بوابة الخادم (مرحلة 13).
    const verifiedSum = (kind: FinancialTxnKind) =>
      txns
        .filter(
          (t) =>
            t.kind === kind &&
            t.direction === "in" &&
            !t.isVoid &&
            (t.status === "verified" || t.status === "approved_for_release")
        )
        .reduce((sum, t) => sum + (t.amount ?? 0), 0);
    if (deal?.dealType === "rent") {
      const monthly = deal.offerAmount ?? 0;
      return (deal.depositMonths ?? 0) > 0
        ? verifiedSum("rent_security_deposit") >= rentSecurityAmount(monthly, deal.depositMonths)
        : verifiedSum("rent_advance") >= monthly && monthly > 0;
    }
    return verifiedSum("deposit") > 0;
  }, [txns, deal?.dealType, deal?.offerAmount, deal?.depositMonths]);
  const canConfirmDeposit = isBuyer && deal?.stage === "offer_accepted" && depositHeld;

  // ملخص الضمان (بيع): مجموع المال الوارد المحفوظ مقابل مبلغ العرض المقبول.
  const escrowHeld = useMemo(
    () =>
      txns
        .filter((t) => t.direction === "in" && !t.isVoid && (t.status === "verified" || t.status === "approved_for_release"))
        .reduce((sum, t) => sum + (t.amount ?? 0), 0),
    [txns]
  );
  const escrowRequired =
    dealType === "rent"
      ? rentRequiredHeld(deal?.offerAmount ?? 0, deal?.depositMonths)
      : deal?.offerAmount ?? 0;
  const escrowRemaining = Math.max(escrowRequired - escrowHeld, 0);
  const escrowComplete = escrowRequired > 0 && escrowHeld >= escrowRequired;

  const loadCore = useCallback(
    async (asRefresh = false) => {
      if (dealId == null) return;
      if (asRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const d = await svc.getDeal(dealId);
        if (d == null) {
          setError(t("pays.loadFail"));
        } else {
          const [foundListing, p, myRoles, foundLawyer, ver] = await Promise.all([
            svc.getListing(d.listingId),
            svc.getProfile(myId),
            svc.myStaffRoles(),
            svc.getLawyerAssignment(dealId),
            svc.getLatestPropertyVerification(d.listingId).catch(() => null),
          ]);
          setDeal(d);
          setListing(foundListing);
          setProfile(p);
          setRoles(myRoles ?? []);
          setLawyer(foundLawyer);
          setVerification(ver);
        }
      } catch (e) {
        setError(humanErrorMessage(e, t, t("pays.loadFail")));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [dealId, myId]
  );

  const reloadFin = useCallback(async () => {
    if (dealId == null) return;
    // كانت أية فشلٍ هنا صامتة: تُفرَّغ الأقسام المالية (المعاملات/الدفتر)
    // بلا تنبيه فيبدو المستخدم أمام أرقام صفرية بلا تفسير. النجاح يحفظ حالته
    // ويُمسح الإنذار؛ والفشل يُبقي آخر بيانات معروفة مع لافتة إعادة محاولة.
    let flagged = false;
    try {
      const [txList, ledgerRows] = await Promise.all([
        svc.listTransactionsForDeal(dealId),
        svc.dealLedger(dealId),
      ]);
      setTxns(txList);
      setLedger(ledgerRows);
      const approvalMap: Record<string, DealApproval[]> = {};
      for (const txn of txList) {
        approvalMap[txn.id] = await svc.listApprovalsForTxn(txn.id).catch(() => {
          flagged = true;
          return [] as DealApproval[];
        });
      }
      setApprovalsById(approvalMap);
      const foundBank = await svc.platformBankAccount().catch(() => null);
      setPlatformBank(foundBank);
      const myList = await svc.myBankLast4().catch(() => {
        flagged = true;
        return [] as BankAccountLite[];
      });
      setMyBank(myList);
      const receiving = await svc.dealReceivingAccounts(dealId).catch(() => {
        flagged = true;
        return [] as BankAccountForDeal[];
      });
      setDealBanks(receiving);
      const receipts = await svc.listPayoutReceipts(dealId).catch(() => {
        flagged = true;
        return [] as EscrowPayoutReceipt[];
      });
      setPayoutReceipts(receipts);
      setSignatures(await svc.listContractSignatures(dealId).catch(() => []));
      if (isOperator) {
        const fullList = await svc.dealReceivingAccountsFull(dealId).catch(() => {
          flagged = true;
          return [] as BankAccountFullForDeal[];
        });
        setDealBanksFull(fullList);
      } else {
        setDealBanksFull([]);
      }
    } catch {
      flagged = true;
    }
    setFinError(flagged ? t("mylistings.genericError") : null);
  }, [dealId, isOperator]);

  const viewProof = async (txn: FinancialTransaction) => {
    const path = txn.sellerReceiptPath ?? txn.proofPath;
    if (!path) return;
    setProofBusy(`view:${txn.id}`);
    try {
      const url = await svc.getTransactionProofUrl(path);
      setProofUrls((prev) => ({ ...prev, [txn.id]: url }));
      setProofKinds((prev) => ({ ...prev, [txn.id]: proofKindFromPath(path) }));
      if (url) {
        setOpenProof(txn.id);
      } else {
        notifyAlert(t("pays.createFail"), t("pays.proofViewUnavailable"));
      }
    } catch (e) {
      notifyAlert(t("pays.createFail"), humanErrorMessage(e, t, t("pays.proofViewUnavailable")));
    } finally {
      setProofBusy(null);
    }
  };

  const viewDepositSentProof = async (txn: FinancialTransaction) => {
    const path = txn.depositSentProofPath;
    if (!path) return;
    setProofBusy(`view:${txn.id}`);
    try {
      const url = await svc.getTransactionProofUrl(path);
      setProofUrls((prev) => ({ ...prev, [txn.id]: url }));
      setProofKinds((prev) => ({ ...prev, [txn.id]: proofKindFromPath(path) }));
      if (url) setOpenProof(txn.id);
      else notifyAlert(t("pays.createFail"), t("pays.proofViewUnavailable"));
    } catch (e) {
      notifyAlert(t("pays.createFail"), humanErrorMessage(e, t, t("pays.proofViewUnavailable")));
    } finally {
      setProofBusy(null);
    }
  };

  useEffect(() => {
    (async () => {
      if (!dealId) return;
      await loadCore();
      // طلب دفع منتهي المهلة لا يحبس الصفقة: يُكنس ذاتيًا عند فتح الشاشة.
      await svc.expireMyStaleTransactions(dealId).catch(() => 0);
      await reloadFin().catch(() => undefined);
      setLoading(false);
    })();
  }, [dealId, loadCore, reloadFin]);

  const refresh = async () => {
    await loadCore(true);
    await reloadFin().catch(() => undefined);
  };

  const runBusy = async (key: string, fn: () => Promise<unknown>, actionLabel: string, doneMsg?: string) => {
    setBusy(key);
    try {
      await fn();
      await reloadFin();
      notifyAlert(t("pays.opDone", { action: actionLabel }), doneMsg);
    } catch (e) {
      notifyAlert(t("pays.opFail", { action: actionLabel }), humanErrorMessage(e, t));
    } finally {
      setBusy(null);
    }
  };

  const confirmDeposit = () =>
    void runBusy(
      "confirmDeposit",
      async () => {
        if (!deal) return;
        await svc.advanceDealStage(deal.id, "deposit_paid");
        await loadCore();
      },
      t("pays.confirmDepositButton"),
      t("pays.confirmDepositDone")
    );

  const doCreate = () => {
    if (!titleVerified) {
      // حماية مزدوجة: الواجهة تحجب النموذج، وهذا يمنع أي محاولة مباشرة.
      notifyAlert(t("pays.createFail"), t("pays.verificationRequired"));
      return;
    }
    const numeric = Number(amount.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, "."));
    if (!Number.isFinite(numeric) || numeric <= 0) {
      notifyAlert(t("pays.createFail"), t("pays.amountLabel", { currency }));
      return;
    }
    const oneTimeDeposits: FinancialTxnKind[] = dealType === "rent" ? ["rent_security_deposit"] : ["deposit"];
    if (oneTimeDeposits.includes(kind)) {
      const existing = txns.find(
        (x) => !x.isVoid && !x.correctionOf && x.direction === "in" && x.kind === kind && x.status !== "refund_pending" && x.status !== "rejected"
      );
      if (existing) {
        const priceKind = dealType === "rent" ? "rent_advance" : "purchase_price";
        notifyAlert(
          t("pays.createDepositOnceTitle"),
          t("pays.createDepositOnceMsg", {
            amount: (existing.amount ?? 0).toLocaleString("en-US"),
            currency: existing.currency,
            priceKind: t(TXN_KIND_LABELS[priceKind]),
          })
        );
        return;
      }
    }
    if (dealType === "rent" && kind === "rent_security_deposit" && deal?.offerAmount != null && deal.offerAmount > 0) {
      const securityCap = rentSecurityAmount(deal.offerAmount, deal.depositMonths);
      if (numeric > securityCap) {
        notifyAlert(
          t("pays.createDepositRatioTitle"),
          t("pays.rentSecurityCapMsg", {
            cap: securityCap.toLocaleString("en-US"),
            currency,
            months: deal.depositMonths ?? 0,
            offer: deal.offerAmount.toLocaleString("en-US"),
          })
        );
        return;
      }
    }
    if (dealType === "sale" && kind === "deposit" && deal?.offerAmount != null && deal.offerAmount > 0) {
      const depositCap = Math.round(deal.offerAmount * 0.1 * 100) / 100;
      if (numeric > depositCap) {
        notifyAlert(
          t("pays.createDepositRatioTitle"),
          t("pays.createDepositRatioMsg", {
            amount: numeric.toLocaleString("en-US"),
            cap: depositCap.toLocaleString("en-US"),
            currency,
            offer: deal.offerAmount.toLocaleString("en-US"),
          })
        );
        return;
      }
    }
    void runBusy(
      `create`,
      () => svc.createTransaction({ dealId: deal!.id, kind, direction: "in", amount: numeric, purpose: purpose.trim() || null, currency }),
      t("pays.createButton"),
      t("pays.createDone")
    );
  };

  const pickProof = async (txnId: string) => {
    if (!(bankRefs[txnId] ?? "").trim()) {
      notifyAlert(t("pays.createFail"), t("pays.bankReferenceRequired"));
      return;
    }
    try {
      setProofBusy(txnId);
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return; // إلغاء المستخدم ليس خطأ
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
      const base64 = await fileToBase64(asset.uri);
      await svc.storeTransactionProof(txnId, base64, mime, (bankRefs[txnId] ?? "").trim());
      await reloadFin();
      notifyAlert(t("pays.opDone", { action: t("pays.uploadProof") }), t("pays.proofDoneMsg"));
    } catch (e) {
      notifyAlert(t("pays.opFail", { action: t("pays.uploadProof") }), humanErrorMessage(e, t, t("pays.pickFail")));
    } finally {
      setProofBusy(null);
    }
  };

  const pickDepositSent = async (txn: FinancialTransaction) => {
    try {
      setProofBusy(`depsent:${txn.id}`);
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return; // إلغاء المستخدم ليس خطأ
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
      const base64 = await fileToBase64(asset.uri);
      await svc.storeDepositSent(txn.id, base64, depositNote[txn.id] ?? null, mime);
      await reloadFin();
      notifyAlert(t("pays.opDone", { action: t("pays.depositSentAction") }), t("pays.depositSentDoneMsg"));
    } catch (e) {
      notifyAlert(t("pays.opFail", { action: t("pays.depositSentAction") }), humanErrorMessage(e, t, t("pays.pickFail")));
    } finally {
      setProofBusy(null);
    }
  };

  const viewPayoutProof = async (receipt: EscrowPayoutReceipt) => {
    if (!receipt.proofPath) return;
    const key = `payout:${receipt.payee}`;
    setProofBusy(`payoutview:${receipt.payee}`);
    try {
      const url = await svc.getTransactionProofUrl(receipt.proofPath);
      setProofUrls((prev) => ({ ...prev, [key]: url }));
      setProofKinds((prev) => ({ ...prev, [key]: proofKindFromPath(receipt.proofPath) }));
      if (url) setOpenProof(key);
      else notifyAlert(t("pays.createFail"), t("pays.proofViewUnavailable"));
    } catch (e) {
      notifyAlert(t("pays.createFail"), humanErrorMessage(e, t, t("pays.proofViewUnavailable")));
    } finally {
      setProofBusy(null);
    }
  };

  // SR-01: يتحقق من حقول التحويل المؤكدة قبل اختيار الإثبات ورفعه.
  const payoutTransferFor = (payee: PayoutPayee): PayoutTransferConfirmation | null => {
    const bankReference = payoutBankRef[payee].trim();
    const amountConfirmed = Number(
      payoutAmountConfirmed[payee]
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/٫/g, ".")
        .replace(/,/g, ""),
    );
    const confirmedCurrency = (payoutCurrencyConfirmed[payee] ?? currency).trim();
    if (!normalizeBankReference(bankReference) || !Number.isFinite(amountConfirmed) || amountConfirmed <= 0 || !confirmedCurrency) {
      notifyAlert(t("pays.createFail"), t("pays.payoutTransferFieldsRequired"));
      return null;
    }
    return { bankReference, amountConfirmed, currency: confirmedCurrency };
  };

  const pickPayoutProof = async (payee: PayoutPayee) => {
    const transfer = payoutTransferFor(payee);
    if (!transfer) return;
    try {
      setProofBusy(`payout:${payee}`);
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return; // إلغاء المستخدم ليس خطأ
      const asset = result.assets[0];
      const lower = (asset.name ?? asset.uri).toLowerCase();
      const mime = asset.mimeType ?? (lower.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
      const base64 = await fileToBase64(asset.uri);
      await svc.storePayoutProof(deal!.id, payee, base64, payoutNote[payee] ?? null, mime, transfer);
      await reloadFin();
      notifyAlert(t("pays.opDone", { action: t("pays.payoutAction") }), t("pays.payoutDoneMsg"));
    } catch (e) {
      notifyAlert(t("pays.opFail", { action: t("pays.payoutAction") }), humanErrorMessage(e, t, t("pays.pickFail")));
    } finally {
      setProofBusy(null);
    }
  };

  const resendPayout = (payee: PayoutPayee) =>
    void runBusy(
      `payoutresend:${payee}`,
      () => svc.resendPayoutNotification(deal!.id, payee),
      t("pays.payoutResendAction"),
      t("pays.payoutResendDone")
    );

  const confirmPayout = (payee: PayoutPayee, ackText: string) => {
    // SR-01: حوار التأكيد يعرض نص الإقرار نفسه الذي سيُحفظ مع التأكيد.
    confirmAndRun(
      t("pays.payoutConfirmTitle"),
      ackText,
      t("pays.payoutConfirmButton"),
      () => void runBusy(`payoutconfirm:${payee}`, () => svc.confirmPayoutReceipt(deal!.id, payee, ackText), t("pays.payoutConfirmAction"), t("pays.payoutConfirmDone"))
    );
  };

  const disputePayout = (payee: PayoutPayee) => {
    const reason = payoutDisputeReason[payee].trim();
    if (!reason) {
      notifyAlert(t("pays.createFail"), t("pays.payoutDisputeReasonRequired"));
      return;
    }
    confirmAndRun(
      t("pays.payoutDisputeButton"),
      reason,
      t("pays.payoutDisputeButton"),
      () => void runBusy(`payoutdispute:${payee}`, () => svc.disputePayoutReceipt(deal!.id, payee, reason), t("pays.payoutDisputeAction"), t("pays.payoutDisputeDone"))
    );
  };

  const approveAs = (txn: FinancialTransaction, role: DealApprovalRole) => {
    confirmAndRun(
      t("pays.approveRelease", { role: t(ROLE_LABELS[role]) }),
      t("pays.approveConfirmMsg"),
      t("pays.approveRelease", { role: t(ROLE_LABELS[role]) }),
      () => void runBusy(`approve:${txn.id}`, () => svc.approveRelease(txn.id, role), t("pays.approveRelease", { role: t(ROLE_LABELS[role]) }), t("pays.approveDone"))
    );
  };

  const raiseDispute = () => {
    const reason = disputeReason.trim();
    if (!reason) {
      notifyAlert(t("pays.createFail"), t("pays.disputeReasonNeeded"));
      return;
    }
    confirmAndRun(t("ux.disputeConfirmTitle"), t("ux.disputeConfirmMsg"), t("pays.disputeRaiseButton"), () =>
    void runBusy(
      "raiseDispute",
      () => svc.raiseDealDispute(deal!.id, reason),
      t("pays.disputeRaiseButton"),
      t("pays.disputeRaisedMsg")
    ));
  };

  const resolveDispute = () => {
    const resolution = disputeResolution.trim();
    if (!resolution) {
      notifyAlert(t("pays.createFail"), t("pays.disputeResolutionNeeded"));
      return;
    }
    void runBusy(
      "resolveDispute",
      () => svc.resolveDealDispute(deal!.id, resolution),
      t("pays.disputeResolveButton"),
      t("pays.disputeResolvedMsg")
    );
  };

  if (loading) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator color={colors.secondary} />
      </View>
    );
  }

  if (error || !deal) {
    return (
      <View style={styles.screen}>
        <Ionicons name="lock-closed-outline" size={32} color={colors.onSurfaceVariant} />
        <Text style={styles.empty}>{error || t("pays.loadFail")}</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        contentContainerStyle={styles.content}
      >
        <Text style={styles.header}>{t("pays.screenTitle")}</Text>

        {finError ? (
          <View style={styles.warnCard}>
            <Ionicons name="cloud-offline-outline" size={22} color={colors.onSurfaceVariant} />
            <Text style={styles.warnText}>{finError}</Text>
            <Pressable style={styles.retryPill} onPress={() => void refresh()}>
              <Text style={styles.retryPillText}>{t("profile.tryAgain")}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("pays.disputeCardTitle")}</Text>
          {!disputed && (isBuyer || isSeller || isOperator) && (
            <>
              <TextInput
                style={styles.input}
                placeholder={t("pays.disputeReasonPlaceholder")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={disputeReason}
                onChangeText={setDisputeReason}
                multiline
              />
              <Pressable style={[styles.rejectButton, busy != null && styles.disabled]} onPress={raiseDispute} disabled={busy != null}>
                <Text style={styles.rejectButtonText}>{busy === "raiseDispute" ? "…" : t("pays.disputeRaiseButton")}</Text>
              </Pressable>
            </>
          )}
          {disputed && (
            <>
              <Text style={styles.disputedText}>{t("pays.disputedNotice")}</Text>
              {deal?.disputeReason ? <Text style={styles.hint}>{deal.disputeReason}</Text> : null}
              {isOperator && (
                <>
                  <TextInput
                    style={styles.input}
                    placeholder={t("pays.disputeResolutionPlaceholder")}
                    placeholderTextColor={colors.onSurfaceVariant}
                    value={disputeResolution}
                    onChangeText={setDisputeResolution}
                    multiline
                  />
                  <Pressable style={[styles.primaryButton, busy != null && styles.disabled]} onPress={resolveDispute} disabled={busy != null}>
                    <Text style={styles.primaryButtonText}>{busy === "resolveDispute" ? "…" : t("pays.disputeResolveButton")}</Text>
                  </Pressable>
                </>
              )}
            </>
          )}
          {!disputed && !isBuyer && !isSeller && !isOperator && <Text style={styles.hint}>{t("pays.disputeInfo")}</Text>}
        </View>

        {canConfirmDeposit && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.confirmDepositTitle")}</Text>
            <Text style={styles.hint}>{t("pays.confirmDepositBody")}</Text>
            <Pressable
              style={[styles.primaryButton, busy != null && styles.disabled]}
              onPress={confirmDeposit}
              disabled={busy != null}
            >
              <Text style={styles.primaryButtonText}>
                {busy === "confirmDeposit" ? "…" : t("pays.confirmDepositButton")}
              </Text>
            </Pressable>
          </View>
        )}

        {isBuyer ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.platformBankTitle")}</Text>

            {platformBank ? (
              <>
                <Text style={styles.bankLine}>
                  {t("pays.bankMaskedLine", { bank: platformBank.bankName, holder: platformBank.accountHolder, last4: platformBank.last4 })}
                </Text>
                <Text style={styles.hint}>
                  {t("pays.bankFullLine", { account: platformBank.accountFull, iban: platformBank.ibanFull ?? "—" })}
                </Text>
                {platformBank.shortRef ? (
                  <Text style={styles.bankLine}>{t("pays.platformShortRef", { ref: platformBank.shortRef })}</Text>
                ) : null}
                <View style={styles.qrWrap}>
                  <QRCode
                    value={platformQrValue}
                    size={168}
                    backgroundColor={colors.surfaceContainerLow}
                    color={colors.onSurface}
                  />
                </View>
                <Text style={styles.bankLine}>{t("pays.platformBankQr")}</Text>
                <Text style={styles.hint}>{t("pays.platformBankQrTip")}</Text>
                <Text style={styles.hint}>{t("pays.platformBankTip")}</Text>
              </>
            ) : (
              <>
                <Text style={styles.hint}>{t("pays.platformBankNone")}</Text>
                <Text style={styles.hint}>{t("pays.platformBankWaitBuyer")}</Text>
              </>
            )}

            {!["offer_accepted", "deposit_paid", "contract_generated"].includes(deal.stage) ? (
              <View style={styles.txnCard}>
                <Text style={styles.cardTitle}>{t("pays.createTitle")}</Text>
                <Text style={styles.hint}>{t("pays.verificationGateBody")}</Text>
              </View>
            ) : !titleVerified ? (
              <View style={styles.txnCard}>
                <Text style={styles.cardTitle}>{t("pays.verificationGateTitle")}</Text>
                <Text style={styles.hint}>{t("pays.verificationGateBody")}</Text>
              </View>
            ) : (
            <View style={styles.txnCard}>
              <Text style={styles.cardTitle}>{t("pays.createTitle")}</Text>
              <Text style={styles.hint}>{t("pays.createExplainShort")}</Text>
              <Text style={styles.hint}>{t("pays.depositRefundPolicy")}</Text>
              {dealType === "rent" && deal?.offerAmount != null && deal.offerAmount > 0 && (
                <Text style={styles.hint}>
                  {t("pays.rentSecurityCapMsg", {
                    cap: rentSecurityAmount(deal.offerAmount, deal.depositMonths).toLocaleString("en-US"),
                    currency,
                    months: deal.depositMonths ?? 0,
                    offer: deal.offerAmount.toLocaleString("en-US"),
                  })}
                </Text>
              )}
              {dealType === "sale" &&
                deal?.offerAmount != null &&
                deal.offerAmount > 0 && (
                  <Text style={styles.hint}>
                    {t("pays.createDepositRatioMsg", {
                      amount: "—",
                      cap: (Math.round(deal.offerAmount * 0.1 * 100) / 100).toLocaleString("en-US"),
                      currency,
                      offer: deal.offerAmount.toLocaleString("en-US"),
                    })}
                  </Text>
                )}
              {(() => {
                const oneTimeDeposits: FinancialTxnKind[] = dealType === "rent" ? ["rent_security_deposit"] : ["deposit"];
                const existingDeposit = txns.find(
                  (x) => !x.isVoid && !x.correctionOf && x.direction === "in" && oneTimeDeposits.includes(x.kind) && x.status !== "refund_pending" && x.status !== "rejected"
                );
                if (!existingDeposit) {
                  return null;
                }
                const priceKind = dealType === "rent" ? "rent_advance" : "purchase_price";
                return (
                  <Text style={styles.hint}>
                    {t("pays.createDepositOnceMsg", {
                      amount: (existingDeposit.amount ?? 0).toLocaleString("en-US"),
                      currency: existingDeposit.currency,
                      priceKind: t(TXN_KIND_LABELS[priceKind]),
                    })}
                  </Text>
                );
              })()}
              <TextInput
                testID="qa-payment-amount-input"
                style={styles.input}
                keyboardType="numeric"
                placeholder={t("pays.amountLabel", { currency })}
                placeholderTextColor={colors.onSurfaceVariant}
                value={amount}
                onChangeText={setAmount}
              />
              <View style={styles.chipRow}>
                {buyableKinds.map((k) => (
                  <ChipView
                    key={k}
                    label={t(TXN_KIND_LABELS[k])}
                    active={kind === k}
                    onPress={() => setKind(k)}
                    styles={{ chip: styles.chip, chipActive: styles.chipActive, chipText: styles.chipText, chipTextActive: styles.chipTextActive }}
                  />
                ))}
              </View>
              <TextInput
                style={styles.input}
                placeholder={t("pays.purposeLabel")}
                placeholderTextColor={colors.onSurfaceVariant}
                value={purpose}
                onChangeText={setPurpose}
              />
              <Pressable style={[styles.primaryButton, busy != null && styles.disabled]} onPress={doCreate} disabled={busy != null}>
                <Text style={styles.primaryButtonText}>{busy === "create" ? "…" : t("pays.createButton")}</Text>
              </Pressable>
            </View>
            )}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.platformBankTitle")}</Text>
            {platformBank ? (
              <>
                <Text style={styles.bankLine}>
                  {t("pays.bankMaskedLine", { bank: platformBank.bankName, holder: platformBank.accountHolder, last4: platformBank.last4 })}
                </Text>
                {isOperator && (
                  <Text style={styles.hint}>
                    {t("pays.bankFullLine", { account: platformBank.accountFull, iban: platformBank.ibanFull ?? "—" })}
                  </Text>
                )}
                {platformBank.shortRef ? (
                  <Text style={styles.bankLine}>{t("pays.platformShortRef", { ref: platformBank.shortRef })}</Text>
                ) : null}
                <Text style={styles.hint}>{t("pays.platformBankTip")}</Text>
              </>
            ) : (
              <Text style={styles.hint}>{t("pays.platformBankNone")}</Text>
            )}
          </View>
        )}

        {(
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.escrowSummaryTitle")}</Text>
            {deal?.offerAmount != null ? (
              <>
                <Text style={styles.bankLine}>
                  {dealType === "rent"
                    ? t("pays.rentEscrowOffer", {
                        amount: (deal.offerAmount ?? 0).toLocaleString("en-US"),
                        currency,
                        security: rentSecurityAmount(deal.offerAmount ?? 0, deal.depositMonths).toLocaleString("en-US"),
                        required: escrowRequired.toLocaleString("en-US"),
                      })
                    : t("pays.escrowOffer", { amount: (deal.offerAmount ?? 0).toLocaleString("en-US"), currency })}
                </Text>
                <Text style={styles.bankLine}>
                  {t("pays.escrowHeld", { amount: escrowHeld.toLocaleString("en-US"), currency })}
                </Text>
                {escrowComplete ? (
                  <Text style={styles.hint}>{t("pays.escrowComplete")}</Text>
                ) : (
                  <Text style={styles.hint}>
                    {t("pays.escrowRemaining", { amount: escrowRemaining.toLocaleString("en-US"), currency })}
                  </Text>
                )}
                {deal.escrowStatus === "disbursed" ? (
                  <Text style={styles.hint}>{t("pays.escrowStatusDisbursed")}</Text>
                ) : escrowHeld > 0 ? (
                  <Text style={styles.hint}>{t("pays.escrowStatusHold")}</Text>
                ) : (
                  <Text style={styles.hint}>{t("pays.escrowStatusNone")}</Text>
                )}
              </>
            ) : (
              <Text style={styles.hint}>{t("pays.escrowStatusNone")}</Text>
            )}
          </View>
        )}

        {isOperator && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.receivingTitle")}</Text>
            <Text style={styles.hint}>{t("pays.receivingHint")}</Text>
            {dealBanks.length === 0 ? (
              <Text style={styles.hint}>{t("pays.bankNoAccount")}</Text>
            ) : (
              dealBanks.map((acc) => {
                const full = dealBanksFull.find((f) => f.party === acc.party);
                return (
                  <View key={acc.party} style={styles.txnCard}>
                    <Text style={styles.txnTitle} numberOfLines={1}>
                      {t(acc.party === "seller" ? "pays.receivingPartySeller" : "pays.receivingPartyLawyer")}
                    </Text>
                    <Text style={styles.bankLine}>
                      {t("pays.bankMaskedLine", { bank: acc.bankName, holder: acc.accountHolder, last4: acc.last4 })}
                    </Text>
                    {acc.isVerified ? <Text style={styles.hint}>{t("pays.bankVerified")}</Text> : null}
                    {full ? (
                      <Text style={styles.hint}>
                        {t("pays.bankFullLine", { account: full.accountFull, iban: full.ibanFull ?? "—" })}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        )}

        {false && isOperator && (() => {
          const heldDeposits = txns.filter(
            (t) =>
              t.kind === "deposit" &&
              t.direction === "in" &&
              !t.isVoid &&
              (t.status === "verified" || t.status === "approved_for_release")
          );
          if (heldDeposits.length === 0) return null;
          return (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("pays.depositSentTitle")}</Text>
              <Text style={styles.hint}>{t("pays.depositSentHint")}</Text>
              {heldDeposits.map((txn) => (
                <View key={txn.id} style={styles.txnCard}>
                  <Text style={styles.txnTitle} numberOfLines={1}>
                    {t(TXN_KIND_LABELS[txn.kind])} — {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency}
                  </Text>
                  {txn.depositSentAt ? (
                    <>
                      <Text style={styles.hint}>{t("pays.depositSentRecorded")}</Text>
                      <Text style={styles.hint}>{t("pays.depositHeldInEscrow")}</Text>
                      {!txn.sellerAckAt ? (
                        <Text style={styles.hint}>{t("pays.depositAwaitingReceipt")}</Text>
                      ) : null}
                      {txn.depositSentNote ? <Text style={styles.hint}>{txn.depositSentNote}</Text> : null}
                      {txn.depositSentProofPath ? (
                        <Pressable onPress={() => void viewDepositSentProof(txn)} disabled={proofBusy != null}>
                          <Text style={styles.secondaryButtonText}>{t("pays.depositSentViewProof")}</Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <TextInput
                        style={styles.input}
                        multiline
                        placeholder={t("pays.depositSentNotePlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={depositNote[txn.id] ?? ""}
                        onChangeText={(v) => setDepositNote((prev) => ({ ...prev, [txn.id]: v }))}
                      />
                      <Pressable
                        style={[styles.secondaryButton, proofBusy != null && styles.disabled]}
                        onPress={() => void pickDepositSent(txn)}
                        disabled={proofBusy != null}
                      >
                        <Text style={styles.secondaryButtonText}>
                          {proofBusy === `depsent:${txn.id}` ? t("pays.depositSentUploading") : t("pays.depositSentButton")}
                        </Text>
                      </Pressable>
                    </>
                  )}
                </View>
              ))}
            </View>
          );
        })()}

        {isOperator && dealType === "sale" && deal?.stage === "contract_generated" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.payoutTitle")}</Text>
            <Text style={styles.hint}>{t("pays.payoutHint")}</Text>
            {!(
              signatures.some((x) => x.role === "buyer") &&
              signatures.some((x) => x.role === "seller") &&
              (!(lawyer && lawyer.status === "accepted") || signatures.some((x) => x.role === "lawyer"))
            ) ? (
              <Text style={styles.hint}>{t("pays.escrowReleaseLocked")}</Text>
            ) : null}
            {(["seller", "lawyer"] as PayoutPayee[]).map((payee) => {
              if (payee === "lawyer" && !(lawyer && lawyer.status === "accepted")) return null;
              const receipt = payoutReceipts.find((r) => r.payee === payee) ?? null;
              const amountLabel =
                receipt?.amount == null ? "—" : receipt.amount.toLocaleString("en-US");
              return (
                <View key={payee} style={styles.txnCard}>
                  <Text style={styles.txnTitle} numberOfLines={1}>
                    {t(payee === "seller" ? "pays.payoutPayeeSeller" : "pays.payoutPayeeLawyer")}
                  </Text>
                  {receipt?.receivedAt ? (
                    <>
                      <Text style={styles.hint}>{t("pays.payoutReceived", { amount: amountLabel, currency })}</Text>
                      {receipt.bankReference ? <Text style={styles.hint}>{t("pays.payoutBankReference", { ref: receipt.bankReference })}</Text> : null}
                      {receipt.disputedAt ? <Text style={styles.hint}>{t("pays.payoutDisputedLine", { reason: receipt.disputeReason ?? "" })}</Text> : null}
                      {receipt.proofPath ? (
                        <Pressable onPress={() => void viewPayoutProof(receipt)} disabled={proofBusy != null}>
                          <Text style={styles.secondaryButtonText}>{t("pays.payoutViewProof")}</Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : receipt?.sentAt ? (
                    <>
                      <Text style={styles.hint}>{t("pays.payoutSent", { amount: amountLabel, currency })}</Text>
                      {receipt.bankReference ? <Text style={styles.hint}>{t("pays.payoutBankReference", { ref: receipt.bankReference })}</Text> : null}
                      {receipt.disputedAt ? <Text style={styles.hint}>{t("pays.payoutDisputedLine", { reason: receipt.disputeReason ?? "" })}</Text> : null}
                      {receipt.note ? <Text style={styles.hint}>{receipt.note}</Text> : null}
                      {receipt.proofPath ? (
                        <Pressable onPress={() => void viewPayoutProof(receipt)} disabled={proofBusy != null}>
                          <Text style={styles.secondaryButtonText}>{t("pays.payoutViewProof")}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={[styles.secondaryButton, busy != null && styles.disabled]}
                        onPress={() => resendPayout(payee)}
                        disabled={busy != null}
                      >
                        <Text style={styles.secondaryButtonText}>
                          {busy === `payoutresend:${payee}` ? "…" : t("pays.payoutResendButton")}
                        </Text>
                      </Pressable>
                    </>
                  ) : (
                    <>
                      <TextInput
                        style={styles.input}
                        placeholder={t("pays.payoutBankReferencePlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={payoutBankRef[payee]}
                        onChangeText={(v) => setPayoutBankRef((prev) => ({ ...prev, [payee]: v }))}
                      />
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        placeholder={t("pays.payoutAmountConfirmedPlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={payoutAmountConfirmed[payee]}
                        onChangeText={(v) => setPayoutAmountConfirmed((prev) => ({ ...prev, [payee]: v }))}
                      />
                      <TextInput
                        style={styles.input}
                        placeholder={t("pays.payoutCurrencyPlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={payoutCurrencyConfirmed[payee] ?? currency}
                        onChangeText={(v) => setPayoutCurrencyConfirmed((prev) => ({ ...prev, [payee]: v }))}
                      />
                      <TextInput
                        style={styles.input}
                        multiline
                        placeholder={t("pays.payoutNotePlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={payoutNote[payee]}
                        onChangeText={(v) => setPayoutNote((prev) => ({ ...prev, [payee]: v }))}
                      />
                      <Pressable
                        style={[styles.secondaryButton, (proofBusy != null || !signatures.some((x) => x.role === "buyer") || !signatures.some((x) => x.role === "seller")) && styles.disabled]}
                        onPress={() => void pickPayoutProof(payee)}
                        disabled={proofBusy != null || !signatures.some((x) => x.role === "buyer") || !signatures.some((x) => x.role === "seller") || Boolean(lawyer && lawyer.status === "accepted" && !signatures.some((x) => x.role === "lawyer"))}
                      >
                        <Text style={styles.secondaryButtonText}>
                          {proofBusy === `payout:${payee}` ? t("pays.payoutUploading") : t("pays.payoutButton")}
                        </Text>
                      </Pressable>
                    </>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {(isSeller || isAssignedLawyer) && dealType === "sale" && (() => {
          const myPayee: PayoutPayee = isSeller ? "seller" : "lawyer";
          const receipt = payoutReceipts.find((r) => r.payee === myPayee);
          if (!receipt?.sentAt) return null;
          const amountLabel = receipt.amount == null ? "—" : receipt.amount.toLocaleString("en-US");
          // SR-01: نص الإقرار المعروض قبل التأكيد هو نفسه المحفوظ معه.
          const ackText = t("pays.payoutAckText", { amount: amountLabel, currency });
          return (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("pays.payoutConfirmTitle")}</Text>
              {receipt.bankReference ? <Text style={styles.hint}>{t("pays.payoutBankReference", { ref: receipt.bankReference })}</Text> : null}
              {receipt.receivedAt ? (
                <>
                  <Text style={styles.hint}>{t("pays.payoutConfirmDone")}</Text>
                  {receipt.ackText ? <Text style={styles.hint}>{receipt.ackText}</Text> : null}
                </>
              ) : (
                <>
                  <Text style={styles.hint}>{t("pays.payoutConfirmBody", { amount: amountLabel, currency })}</Text>
                  <Text style={styles.hint}>{ackText}</Text>
                  {receipt.proofPath ? (
                    <Pressable onPress={() => void viewPayoutProof(receipt)} disabled={proofBusy != null}>
                      <Text style={styles.secondaryButtonText}>{t("pays.payoutViewProof")}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={[styles.primaryButton, busy != null && styles.disabled]}
                    onPress={() => confirmPayout(myPayee, ackText)}
                    disabled={busy != null}
                  >
                    <Text style={styles.primaryButtonText}>
                      {busy === `payoutconfirm:${myPayee}` ? "…" : t("pays.payoutConfirmButton")}
                    </Text>
                  </Pressable>
                  {receipt.disputedAt ? (
                    <Text style={styles.hint}>{t("pays.payoutDisputedLine", { reason: receipt.disputeReason ?? "" })}</Text>
                  ) : (
                    <>
                      <TextInput
                        style={styles.input}
                        multiline
                        placeholder={t("pays.payoutDisputeReasonPlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={payoutDisputeReason[myPayee]}
                        onChangeText={(v) => setPayoutDisputeReason((prev) => ({ ...prev, [myPayee]: v }))}
                      />
                      <Pressable
                        style={[styles.secondaryButton, busy != null && styles.disabled]}
                        onPress={() => disputePayout(myPayee)}
                        disabled={busy != null}
                      >
                        <Text style={styles.secondaryButtonText}>
                          {busy === `payoutdispute:${myPayee}` ? "…" : t("pays.payoutDisputeButton")}
                        </Text>
                      </Pressable>
                    </>
                  )}
                </>
              )}
            </View>
          );
        })()}

        {(isSeller || isAssignedLawyer) && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("pays.myReceivingBankTitle")}</Text>
            <Text style={styles.hint}>{t("pays.bankMyHint")}</Text>
            {myBank.length === 0 ? (
              <Text style={styles.hint}>{t("pays.bankNoAccount")}</Text>
            ) : (
              myBank.map((b) => (
                <Text key={`${b.bankName}-${b.last4}`} style={styles.bankLine}>
                  {t("pays.bankMaskedLine", { bank: b.bankName, holder: b.accountHolder, last4: b.last4 })}
                  {b.isVerified ? ` (${t("pays.bankVerified")})` : ""}
                </Text>
              ))
            )}
            <Pressable style={styles.secondaryButton} onPress={() => router.push("/profile")}>
              <Text style={styles.secondaryButtonText}>{t("pays.bankManageInProfile")}</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("pays.transactionsTitle")}</Text>
          {txns.length === 0 ? (
            <Text style={styles.hint}>{t("pays.emptyTransactions")}</Text>
          ) : (
            txns
              .filter((txn) => !txn.isVoid && !txn.correctionOf)
              .map((txn) => {
              const approvals = approvalsById[txn.id] ?? [];
              const alreadyApproved = approvals.some((a) => a.approverId === myId);
              const wantsBuyer = isBuyer && !alreadyApproved && (txn.status === "verified" || txn.status === "approved_for_release");
              const wantsSeller = isSeller && !alreadyApproved && txnsAreForRelease(txn.status);
              const wantsLawyer = isAssignedLawyer && !alreadyApproved && txnsAreForRelease(txn.status);
              const verifiableStatus =
                txn.direction === "in" && !txn.isVoid && (txn.status === "pending" || txn.status === "proof_uploaded" || txn.status === "under_verification");
              // أموال الأطراف المحفوظة (دخول محفوظ) لا تُفرَج سطرًا بسطر —
              // تخرج حصريًا عبر تسجيل التوزيع (escrow_disbursements) بعد العقد،
              // والقرارات المالية للمشغّل تُتخذ من تبويب «المالية» في لوحة الإدارة.
              const heldInboundLocked =
                isOperator && txn.direction === "in" && !txn.isVoid && (txn.status === "verified" || txn.status === "approved_for_release");
              const awaitingOperatorVerify = isOperator && verifiableStatus;
              const awaitingOperatorRelease =
                isOperator && txn.status === "approved_for_release" && !txn.isVoid && txn.direction === "out";
              return (
                <View key={txn.id} style={styles.txnCard}>
                  <View style={styles.txnHead}>
                    <Text style={styles.txnTitle} numberOfLines={1}>
                      {isOperator ? (txn.txnRef ?? txn.id.slice(0, 8)) + " — " + t(TXN_KIND_LABELS[txn.kind]) : `${t(TXN_KIND_LABELS[txn.kind])} — ${(txn.amount ?? 0).toLocaleString("en-US")} ${txn.currency}`}
                    </Text>
                    <Text style={styles.hint}>{t(TXN_STATUS_LABELS[txn.status])}</Text>
                  </View>
                  {txn.direction === "in" ? (
                    <>
                      <Text style={styles.bankLine}>
                        {t("pays.payDone", { amount: (txn.amount ?? 0).toLocaleString("en-US"), currency: txn.currency })}
                      </Text>
                      <Text style={styles.hint}>{t("pays.proofStatus", { status: t(proofStatusKey(txn)) })}</Text>
                      {txn.paymentReference ? (
                        <Text style={styles.bankLine}>{t("pays.paymentReference", { ref: txn.paymentReference })}</Text>
                      ) : null}
                      {txn.status === "pending" && txn.paymentExpiresAt ? (
                        <Text style={styles.hint}>{t("pays.paymentExpires", { date: new Date(txn.paymentExpiresAt).toLocaleString(isArabic ? "ar" : "en") })}</Text>
                      ) : null}
                    </>
                  ) : (
                    <Text style={styles.hint}>
                      {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency} · {t("pays.rowBy", { who: txn.createdBy?.slice(0, 8) ?? "—" })} · {t("pays.directionOut")}
                    </Text>
                  )}
                  {txn.rejectedReason ? <Text style={styles.hint}>{txn.rejectedReason}</Text> : null}
                  {(txn.proofPath != null || txn.sellerReceiptPath != null) && (
                    <Pressable
                      style={[styles.secondaryButton, proofBusy != null && styles.disabled]}
                      onPress={() => void viewProof(txn)}
                      disabled={proofBusy != null}
                    >
                      <Text style={styles.secondaryButtonText}>
                        {proofBusy === `view:${txn.id}` ? t("pays.proofOpening") : t("pays.viewProof")}
                      </Text>
                    </Pressable>
                  )}
                  {txn.proofPath == null && txn.createdBy === myId && (txn.status === "pending" || txn.status === "proof_uploaded") && (
                    <>
                      <TextInput
                        style={styles.input}
                        placeholder={t("pays.bankReferencePlaceholder")}
                        placeholderTextColor={colors.onSurfaceVariant}
                        value={bankRefs[txn.id] ?? ""}
                        onChangeText={(v) => setBankRefs((prev) => ({ ...prev, [txn.id]: v }))}
                      />
                      <Pressable style={styles.secondaryButton} onPress={() => void pickProof(txn.id)} disabled={proofBusy != null}>
                        <Text style={styles.secondaryButtonText}>
                          {proofBusy === txn.id ? t("pays.proofUploading") : t("pays.uploadProof")}
                        </Text>
                      </Pressable>
                      <Text style={styles.hint}>{t("pays.uploadProofPdf")}</Text>
                      {txn.status === "pending" && (
                        <Pressable
                          style={[styles.secondaryButton, proofBusy != null && styles.disabled]}
                          disabled={proofBusy != null}
                          onPress={() =>
                            confirmAndRun(t("pays.cancelPendingTitle"), t("pays.cancelPendingMsg"), t("pays.cancelPendingButton"), () =>
                              runBusy(`cancel:${txn.id}`, async () => {
                                await svc.cancelPendingTransaction(txn.id);
                                await reloadFin();
                              }, t("pays.cancelPendingButton"))
                            )
                          }
                        >
                          <Text style={styles.secondaryButtonText}>{t("pays.cancelPendingButton")}</Text>
                        </Pressable>
                      )}
                    </>
                  )}
                  {alreadyApproved && (
                    <Text style={styles.hint}>
                      {t("pays.alreadyApproved", { role: t(ROLE_LABELS[approvals.find((a) => a.approverId === myId)?.role ?? "buyer"]) })}
                    </Text>
                  )}
                  {wantsBuyer && (
                    <Pressable style={styles.primaryButton} onPress={() => approveAs(txn, "buyer")} disabled={busy != null}>
                      <Text style={styles.primaryButtonText}>{t("pays.approveRelease", { role: t(ROLE_LABELS.buyer) })}</Text>
                    </Pressable>
                  )}
                  {wantsSeller && (
                    <Pressable style={styles.primaryButton} onPress={() => approveAs(txn, "seller")} disabled={busy != null}>
                      <Text style={styles.primaryButtonText}>{t("pays.approveRelease", { role: t(ROLE_LABELS.seller) })}</Text>
                    </Pressable>
                  )}
                  {wantsLawyer && (
                    <Pressable style={styles.primaryButton} onPress={() => approveAs(txn, "lawyer")} disabled={busy != null}>
                      <Text style={styles.primaryButtonText}>{t("pays.approveRelease", { role: t(ROLE_LABELS.lawyer) })}</Text>
                    </Pressable>
                  )}
                  {heldInboundLocked && <Text style={styles.hint}>{t("pays.escrowReleaseLocked")}</Text>}
                  {awaitingOperatorVerify && <Text style={styles.hint}>{t("pays.awaitingOperatorVerify")}</Text>}
                  {awaitingOperatorRelease && <Text style={styles.hint}>{t("pays.awaitingOperatorRelease")}</Text>}
                </View>
              );
            })
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("pays.ledgerTitle")}</Text>
          {ledger.length === 0 ? (
            <Text style={styles.hint}>{t("pays.ledgerEmpty")}</Text>
          ) : (
            ledger
              .filter((row) => row.kind !== "correction")
              .map((row: FinancialDealLedgerRow) => (
              <View key={row.id} style={styles.ledgerRow}>
                <View style={styles.txnHead}>
                  <Text style={styles.txnTitle} numberOfLines={1}>
                    {row.txnRef ?? row.id.slice(0, 8)} — {t(TXN_KIND_LABELS[row.kind])}
                  </Text>
                  <Text style={styles.hint}>{t(TXN_STATUS_LABELS[row.status])}</Text>
                </View>
                <Text style={styles.hint}>
                  {(row.amount ?? 0).toLocaleString("en-US")} {row.currency} · {row.direction === "in" ? t("pays.directionIn") : t("pays.directionOut")}
                  {row.isVoid ? ` · ${t("pays.voidTag")}` : ""} · {new Date(row.createdAt).toLocaleString(isArabic ? "ar" : "en")}
                </Text>
              </View>
            ))
          )}
        </View>

        {from === "chat" && conversationId ? (
          <Pressable style={styles.secondaryButton} onPress={() => router.push(`/chat/${conversationId}`)}>
            <Text style={styles.secondaryButtonText}>{t("pays.backToConversation")}</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.secondaryButton} onPress={() => router.back()}>
            <Text style={styles.secondaryButtonText}>{t("deal.cancel")} ←</Text>
          </Pressable>
        )}
      </ScrollView>

      <Modal visible={openProof != null} transparent animationType="fade" onRequestClose={() => setOpenProof(null)}>
        {openProof != null && (() => {
          const url = proofUrls[openProof] ?? "";
          // النوع من مسار الملف نفسه لا من الرابط الموقّع (الروابط كلها https):
          // الصور تُعرض مضمّنة، وPDF/غير المعروف يُفتح خارجيًا.
          const kind = proofKinds[openProof] ?? "unknown";
          const txn = txns.find((x) => x.id === openProof);
          return (
            <View style={styles.modalWrap}>
              <View style={styles.modalCard}>
                <Text style={styles.cardTitle}>{t("pays.viewProofTitle")}</Text>
                {txn ? (
                  <Text style={styles.hint}>
                    {t(TXN_KIND_LABELS[txn.kind])} — {(txn.amount ?? 0).toLocaleString("en-US")} {txn.currency}
                  </Text>
                ) : null}
                {url && kind === "image" ? (
                  <Image source={{ uri: url }} style={styles.proofImage} resizeMode="contain" />
                ) : url ? (
                  <>
                    <Pressable
                      style={styles.primaryButton}
                      onPress={() => {
                        void Linking.openURL(url).catch(() => notifyAlert(t("pays.createFail"), t("pays.proofOpenFail")));
                      }}
                    >
                      <Text style={styles.primaryButtonText}>{t("pays.proofOpenExternal")}</Text>
                    </Pressable>
                    <Text style={styles.hint}>{t("pays.proofPdfHint")}</Text>
                  </>
                ) : (
                  <Text style={styles.hint}>{t("pays.proofViewUnavailable")}</Text>
                )}
                <Pressable style={styles.secondaryButton} onPress={() => setOpenProof(null)}>
                  <Text style={styles.secondaryButtonText}>{t("deal.cancel")}</Text>
                </Pressable>
              </View>
            </View>
          );
        })()}
      </Modal>
    </View>
  );
}

function txnsAreForRelease(status: FinancialTransaction["status"]) {
  return status === "verified" || status === "approved_for_release";
}

function proofStatusKey(txn: FinancialTransaction): string {
  if (txn.proofPath == null) return "pays.proofAwait";
  if (txn.status === "rejected" || txn.status === "refund_pending" || txn.status === "refunded") return "pays.proofRejected";
  if (txn.status === "approved_for_release" || txn.status === "released") return "pays.proofApproved";
  if (txn.status === "verified") return "pays.proofVerified";
  return "pays.proofWithOperator";
}

function ChipView({
  label,
  active,
  onPress,
  styles: st,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  styles: { chip: unknown; chipActive: unknown; chipText: unknown; chipTextActive: unknown };
}) {
  return (
    <Pressable style={[st.chip as object, active && (st.chipActive as object)]} onPress={onPress}>
      <Text style={[st.chipText as object, active && (st.chipTextActive as object)]}>{label}</Text>
    </Pressable>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, paddingTop: 56, paddingHorizontal: spacing.containerMargin },
    scroll: { flex: 1 },
    content: { gap: spacing.lg, paddingBottom: spacing.xl },
    header: { fontSize: typography.headlineLg.fontSize, fontWeight: "700", textAlign: isArabic ? "right" : "left" },
    empty: { color: colors.onSurfaceVariant, textAlign: "center", marginTop: 32, fontSize: typography.bodyMd.fontSize },
  warnCard: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.error,
    padding: spacing.sm,
  },
  warnText: { flex: 1, color: colors.onSurfaceVariant, fontSize: 13 },
  retryPill: { backgroundColor: colors.secondary, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 6 },
  retryPillText: { color: colors.onSecondary, fontWeight: "700", fontSize: 13 },
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      padding: spacing.md,
      gap: spacing.sm,
    },
    cardTitle: { fontSize: typography.headlineMd.fontSize, fontWeight: "700", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    cardSub: {
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      borderRadius: radius.md,
      padding: spacing.sm,
      gap: spacing.xs,
    },
    bankLine: { fontSize: typography.bodyMd.fontSize, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    qrWrap: {
      alignSelf: "center",
      marginVertical: spacing.sm,
      padding: spacing.sm,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: radius.md,
    },
    hint: { color: colors.onSurfaceVariant, fontSize: 13, textAlign: isArabic ? "right" : "left" },
    disputedText: { color: colors.error, fontWeight: "700", fontSize: 13, textAlign: isArabic ? "right" : "left" },
    input: {
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      color: colors.onSurface,
      fontSize: typography.bodyMd.fontSize,
      textAlign: isArabic ? "right" : "left",
      backgroundColor: colors.surfaceContainerLowest,
    },
    chipRow: { flexDirection: isArabic ? "row-reverse" : "row", flexWrap: "wrap", gap: spacing.xs },
    chip: {
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 1,
    },
    chipActive: { backgroundColor: colors.secondary, borderColor: colors.secondary },
    chipText: { fontSize: 13, color: colors.onSurfaceVariant },
    chipTextActive: { color: colors.onSecondary, fontWeight: "700" },
    primaryButton: {
      backgroundColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.md,
      alignItems: "center",
    },
    primaryButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
    secondaryButton: {
      borderWidth: 1,
      borderColor: colors.secondary,
      borderRadius: radius.md,
      paddingVertical: spacing.sm + 2,
      alignItems: "center",
    },
    secondaryButtonText: { color: colors.secondary, fontWeight: "700", fontSize: typography.bodyMd.fontSize },
    approveButton: {
      backgroundColor: colors.secondary,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
    },
    approveButtonText: { color: colors.onSecondary, fontWeight: "700", fontSize: 13 },
    rejectButton: {
      borderWidth: 1,
      borderColor: colors.error,
      borderRadius: radius.full,
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
    },
    rejectButtonText: { color: colors.error, fontWeight: "700", fontSize: 13 },
    txnCard: {
      borderWidth: 1,
      borderColor: colors.surfaceContainerHighest,
      borderRadius: radius.md,
      padding: spacing.sm,
      gap: spacing.xs,
    },
    txnHead: { flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
    txnTitle: { flex: 1, fontSize: 13, fontWeight: "600", color: colors.onSurface, textAlign: isArabic ? "right" : "left" },
    badge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
    badgeVoid: { backgroundColor: colors.errorContainer },
    badgeText: { fontSize: 11, fontWeight: "700", color: colors.onErrorContainer },
    ledgerRow: { borderBottomWidth: 1, borderBottomColor: colors.surfaceContainerHighest, paddingVertical: spacing.xs, gap: 2 },
    disabled: { opacity: 0.5 },
    modalWrap: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", alignItems: "center", padding: spacing.lg },
    modalCard: { width: "100%", maxWidth: 640, backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, alignItems: "stretch" },
    proofImage: { width: "100%", height: 360, backgroundColor: colors.surfaceContainerHighest, borderRadius: radius.md },
  });
}