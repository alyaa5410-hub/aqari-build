import { CURRENCY_FULL_NAME } from "./format";
import type { ContractIdentity, ContractSignature, Deal, IdentityType, Listing, Profile } from "./types";

export interface ContractBuildInput {
  deal: Deal;
  listing: Listing;
  seller: Profile | null;
  buyer: Profile | null;
  /** الاسم القانوني/التسجيلي للبائع (مكتب/شركة إن وجد) — يُفضَّل عند وجوده. */
  sellerLegalName?: string | null;
  buyerLegalName?: string | null;
  /** رقم الهوية (بطاقة قومية/جواز سفر) للبائع — مقنّع (احتياطي عند غياب identities). */
  sellerIdLabel?: string | null;
  buyerIdLabel?: string | null;
  /** موثّق الصفقة: المحامي المُعيَّن أو مكتبه/رقم قيده إذا توفر. */
  lawyerLabel?: string | null;
  lawyerFeePercent?: number | null;
  commissionPercent?: number | null;
  signatures: ContractSignature[];
  /** الشهود (شاهدان عادةً) — تُدرج شهاداتهم في صندوق الإمضاءات بالترتيب. */
  witnesses?: ContractWitnessLine[];
  /**
   * بيانات هوية الأطراف (نوع + رقم كامل) لخانات التواقيع — من
   * fn_deal_contract_identities. عند غيابها يُستخدم sellerIdLabel/buyerIdLabel
   * المقنّع احتياطيًا. الرقم الكامل لا يُكشف إلا لأطراف الصفقة/المشغّل خادميًا.
   */
  identities?: ContractIdentity[];
  generatedAt: string;
}

/** سطر شاهد يُدمج في صندوق الإمضاءات النهائي. */
export interface ContractWitnessLine {
  fullName: string;
  /** نوع الهوية (بطاقة قومية/جواز سفر) — يُعرض قبل الرقم. */
  idType?: IdentityType | null;
  idNumberMasked: string | null;
  signed: boolean;
  /** رابط موقّع قصير الأجل لصورة توقيع الشاهد (من حاوية witness-docs). */
  signatureUrl?: string | null;
}

/** عائلات قوالب العقد — تُجمَّع الأنواع التسعة في ثلاث قوالب بأسس تفصيلية. */
export type ContractFamily = "agri" | "residential" | "commercial";

export function contractFamily(propertyType: string): ContractFamily {
  if (propertyType === "land" || propertyType === "farm") return "agri";
  if (propertyType === "office" || propertyType === "shop" || propertyType === "showroom" || propertyType === "warehouse") return "commercial";
  return "residential"; // villa, apartment, building (وأي نوع غير معروف)
}

export function roleLabel(role: ContractSignature["role"]): string {
  if (role === "seller") return "الطرف الأول (البائع)";
  if (role === "buyer") return "الطرف الثاني (المشتري)";
  return "الموثِّق القانوني (المحامي المُعيَّن)";
}

export function signatureMethodLabel(type: ContractSignature["signatureType"]): string {
  return type === "drawing" ? "توقيع مرسوم يدويًا" : "إقرار بكتابة الاسم";
}

export function formatContractDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ar", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * بصمة قصيرة ثابتة للمستند المُصدَّر (PDF/طباعة) — تُشتق من مرجع الصفقة
 * وتاريخ الإصدار فقط (بلا بيانات شخصية). تُطبع كعلامة مائية متكرّرة وخط سفلي
 * لتتبّع أي نسخة مُصدَّرة وربطها بصفقتها.
 */
export function contractFingerprint(dealId: string, generatedAt: string): string {
  const raw = `${dealId}|${generatedAt}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const ref = dealId.replace(/-/g, "").slice(0, 8).toUpperCase();
  const tag = h.toString(36).toUpperCase().slice(0, 6).padStart(6, "0");
  const stamp = new Date(generatedAt).toISOString().slice(0, 16).replace("T", " ");
  return `${ref}-${tag} · ${stamp}Z`;
}

/** تسمية نوع الهوية بالعربية (بطاقة قومية/جواز سفر) مع صيغة عامة عند الغياب. */
export function idTypeLabel(t: IdentityType | null | undefined): string {
  if (t === "national") return "بطاقة قومية";
  if (t === "passport") return "جواز سفر";
  return "بطاقة شخصية/جواز سفر";
}

function identityFor(input: ContractBuildInput, role: ContractIdentity["role"]): ContractIdentity | undefined {
  return input.identities?.find((i) => i.role === role);
}

/**
 * بند هوية الطرف: "ببطاقة قومية رقم: (X)" — يفضّل الرقم الكامل والنوع من
 * identities، ويسقط إلى الرقم المقنّع (sellerIdLabel/buyerIdLabel) عند الغياب.
 * (تبقى النتيجة متوافقة مع الصيغة القديمة "بطاقة شخصية/جواز سفر رقم: (…)".)
 */
function partyIdentity(input: ContractBuildInput, role: "seller" | "buyer"): string {
  const idn = identityFor(input, role);
  const masked = role === "seller" ? input.sellerIdLabel : input.buyerIdLabel;
  const number = idn?.idNumber ?? masked ?? null;
  if (!number) return "";
  return ` ب${idTypeLabel(idn?.idType)} رقم: (${number})`;
}

/** بند هوية الشاهد — النوع + الرقم المقنّع (رقم الشهود لا يُخزَّن كاملًا). */
function witnessIdentity(w: ContractWitnessLine): string {
  if (!w.idNumberMasked) return "";
  return ` — ${idTypeLabel(w.idType)} رقم (${w.idNumberMasked})`;
}

/**
 * صفة المبيع تفصيلًا حسب عائلة القالب — أقرب صياغة لعقود الواقع السوداني
 * (استعمال المتر المربع، والوصف بالحدود/المرافق بحسب نوع العقار).
 */
function propertyDescription(listing: Listing, family: ContractFamily): string {
  const base = `${listing.title} — ${listing.city}/${listing.district} — مساحة ${listing.areaSqm} م²`;
  if (family === "agri") {
    return `${base}، وهي أرض/مزرعة تُقدَّر مساحتها بالمتر المربع وتُباع/تُؤجَر بحدودها المبيّنة عند المعاينة، مع ما عليها من حقوق ري/صرف ومرور متصلة بها.`;
  }
  if (family === "commercial") {
    return `${base}، وهي وحدة/محل تجاري، ويشمل ما عليها من تجهيزات وتركيبات ثابتة تُبَيَّن تفصيلًا بمحضر التسليم الملحق.`;
  }
  return `${base}، مكون من ${listing.bedrooms} غرف و${listing.bathrooms} حمام، مع ما يخصه من مرافق المبنى المشتركة والمداخل والسلالم.`;
}

/**
 * مولّد قالب البيع/الإيجار صياغة الواقع السوداني.
 * يُراعى الحفاظ على البنية: البسملة، الأطراف بالهوية، التمهيد، وصف المبيع،
 * الثمن/الأجرة، التسليم، ضمان الملكية، الشهود، المحكمة المختصة، ثم صندوق
 * الإمضاءات في نهاية العقد بالترتيب: الطرف الأول ثم الثاني ثم الشاهدان ثم الموثّق.
 */
function buildClauses(input: ContractBuildInput, family: ContractFamily): string[] {
  const { deal, listing, generatedAt } = input;
  const isSale = listing.purpose === "sale";
  const seller = input.sellerLegalName ?? input.seller?.fullName ?? "البائع";
  const buyer = input.buyerLegalName ?? input.buyer?.fullName ?? "المشتري";
  const notary = input.lawyerLabel ?? "المحامي الموثّق";
  const amount = (deal.offerAmount ?? listing.price).toLocaleString("en-US");
  const currency = CURRENCY_FULL_NAME[listing.currency];
  const reasonPrice = isSale ? "الثمن" : "الأجرة";
  const col =
    deal.escrowStatus === "disbursed"
      ? "تم توزيع مبلغ الضمان على الأطراف المستحقة."
      : deal.escrowStatus === "hold"
      ? "المبلغ محجوز لدى المنصة ضمن ضمان الصفقة حتى اكتمال تسليم المستندات."
      : "يدفع المبلغ عبر ضمان المنصة، ويُحتسب وفق آلية الضمان المعتمدة لدى المنصة.";

  const feeLines = [
    input.commissionPercent != null ? `عمولة المنصة: ${input.commissionPercent}% من قيمة الصفقة، تُخصم عند توزيع الضمان.` : null,
    input.lawyerFeePercent != null ? `أتعاب المحامي الموثّق: ${input.lawyerFeePercent}% من قيمة الصفقة، تُخصم من صافي مستحق البائع عند التوزيع.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  const common = [
    "",
    `حُرِّر هذا العقد في يوم ${formatContractDate(generatedAt)} بين كلٍّ من:`,
    ``,
    `أولًا — الطرف الأول (البائع): ${seller}${partyIdentity(input, "seller")} — الجنسية: سوداني.`,
    `ثانيًا — الطرف الثاني (المشتري): ${buyer}${partyIdentity(input, "buyer")} — الجنسية: سوداني.`,
    ``,
    `وبعد أن أقر الطرفان بأهليتهما المعتبرة للتعاقد والتصرف شرعًا وقانونًا، وعدم خضوعهما لأي حجر أو منع من التصرف، اتفقا على ما يلي من شروط وبنود:`,
    ``,
    `البند الأول (التمهيد): يمتلك الطرف الأول العقار محل هذا العقد ويحوزه حيازة هادئة، وقد عاينه الطرف الثاني معاينة تامة نافيةٍ للجهالة، ويُعد هذا التمهيد جزءًا لا يتجزأ من العقد.`,
    ``,
    `البند الثاني (المبيع — الصفة التفصيلية): ${propertyDescription(listing, family)}.`,
    ``,
  ];

  const commonTail = [
    ``,
    `البند الرابع (التسليم): يلتزم الطرف الأول بتسليم المبيع للطرف الثاني خاليًا من الشواغل، ويُحرَّر بذلك محضر وضْع يدٍ يوقّعه الطرفان والشاهدان.`,
    ``,
    `البند الخامس (ضمان الملكية): يقرّ الطرف الأول بأن المبيع خالٍ من أي رهن أو حجز أو حق ارتفاق للغير أو نزاعٍ قضائي، ولم يسبق تصرفه فيه أو الوعد ببيعه، ويضمن عدم التعرض والاستحقاق، فإذا ظهر له مستحق أو تعرّض للطرف الثاني التزم الطرف الأول برد المدفوع كاملًا مع التعويض.`,
    ``,
    `البند السادس (الشهود): لا يصح إبرام هذا العقد إلا بشاهدين حاضرَين لِاجتماع التحقق عبر الفيديو الذي يرتيبه مشغّل المنصة قبل التوقيع، وأثبتا هويتهما ببطاقة قومية أو جواز سفر، ويشهدان بمعاينة الأطراف وتمام إرادتهم.`,
    ``,
    `البند السابع (الموثِّق القانوني): يقوم ${notary} بتوثيق صحة التعامل، والإشراف على سالمة المستندات، وتوثيق حضور الأطراف والشهود اجتماعَ التحقق المذكور.`,
    ``,
    `البند الثامن (الأحكام العامة): لا يصح تعديل أي بند من هذا العقد إلا بموافقة الطرفين والموثِّق، وتُحال النزاعات الناشئة عنه إلى المحاكم المختصة في جمهورية السودان وفق أحكام قانون المعاملات المدنية لسنة 1984م، وهذا العقد سند تعاقدي خاص بين الطرفين ولا يُغني بذاته عن أي إجراء نقل ملكية رسمي.`,
    ``,
    `توقيعات الأطراف والشهود (بالتوقيع الإلكتروني):`,
  ];

  if (isSale) {
    return [
      ...common,
      `البند الثالث (الثمن وآلية السداد): تم هذا البيع نظير ثمن إجمالي قدره ${amount} ${currency}. يدفع المشتري العربون المتفق عليه إلى الحساب البنكي المعتمد للمنصة بعد اعتماد مستندات الملكية. وبعد اكتمال توقيعات العقد المطلوبة، يستكمل المشتري سداد باقي الثمن إلى حساب المنصة. ولا تُحوّل المنصة أي مبلغ للبائع أو المحامي إلا بعد تحقق الشرطين معًا: اكتمال التوقيعات المطلوبة ووصول كامل الثمن إلى حساب المنصة والتحقق منه. عندئذٍ تحوّل المنصة صافي مستحق البائع وأتعاب المحامي إن وجدت إلى الحسابات المعتمدة. ولا يُعد توقيع البائع على هذا العقد إقرارًا باستلام مستحقاته أو مخالصةً بتحويلها إليه؛ ويُثبت الاستلام بإيصال التحويل وإقرار المستلم. ويظل نقل الملكية الرسمي خاضعًا لإجراءات الجهة المختصة خارج المنصة.`,
      feeLines ? `— ${feeLines}` : "",
      ...commonTail,
    ];
  }

  return [
    ...common,
    `البند الثالث (أجرة العقار والمدة): تأجيرُ العقار المذكور نظير أجرة العقار المتفق عليها وقدرها ${amount} ${currency}، ${feeLines ? `وذلك مع: ${feeLines}. ` : ""}وتبدأ المدة من تاريخ وضْع اليد وتنتهي بالمدة المتفق عليها بين الطرفين، ويجوز تجديد الإيجار باتفاق جديد.`,
    ``,
    `بند (صيانة واستعمال): يلتزم المستأجر بالمحافظة على العين المؤجَّرة وعدم تغيير استعمالها أو إدخال تعديلات جوهرية دون إذن كتابي من المؤجِّر، والالتزام بردّ العين عند نهاية المدة بالحالة التي استلمها عليها عدا الهالك بالاستعمال المعتاد.`,
    ...commonTail,
  ];
}

/** الترويسة (البسملة + العنوان + المرجع + التاريخ) — مشتركة بين النص والـ HTML. */
function contractHeader(input: ContractBuildInput): string[] {
  const { deal, listing } = input;
  const title = listing.purpose === "sale" ? "عقد بيــع" : "عقد إيجــار";
  return [
    "بسم الله الرحمن الرحيم",
    "سوق العقار الموحد (عقاري)",
    `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `${title} بالتوقيع الإلكتروني`,
    `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `مرجع الصفقة: ${deal.id}`,
    `تاريخ الاتفاق: ${formatContractDate(deal.createdAt)}.`,
    ``,
  ];
}

/** خاتمة العقد (الأطراف + تاريخ الإصدار + ملخص العقار) — مشتركة. */
function contractTail(input: ContractBuildInput): string[] {
  const { deal, listing } = input;
  const seller = input.sellerLegalName ?? input.seller?.fullName ?? "البائع";
  const buyer = input.buyerLegalName ?? input.buyer?.fullName ?? "المشتري";
  const notary = input.lawyerLabel ?? "المحامي الموثّق";
  const amount = (deal.offerAmount ?? listing.price).toLocaleString("en-US");
  const currency = CURRENCY_FULL_NAME[listing.currency];
  return [
    `أطراف هذا العقد: ${seller} و${buyer}، والموثِّق: ${notary}.`,
    `صدر هذا العقد في ${formatContractDate(input.generatedAt)}، ويحمل تاريخ التوقيع أعلاه اعتمادًا صحيحًا لدى المنصة.`,
    `العقار المبيَّن أعلاه — ${listing.title} — قيمته ${amount} ${currency}.`,
    `تنبيه: هذا العقد سند تعاقدي خاص موثَّق عبر منصّة عقاري، ولا يُعد بذاته صكًّا أو إجراءَ نقلِ ملكية رسمي؛ وتبقى الإجراءات الرسمية لدى الجهات المختصة مسؤولية الأطراف.`,
  ];
}

/** أسطر صندوق الإمضاءات النصية (بائع ← مشتري ← شاهدان ← موثّق). */
function signatureTextLines(input: ContractBuildInput): string[] {
  const { signatures } = input;
  const roleOrder: Record<string, number> = { seller: 0, buyer: 1, lawyer: 2 };
  const ordered = [...signatures].sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9));

  const partyLines = ordered
    .filter((s) => s.role !== "lawyer")
    .map((s) => {
      const identity = s.role === "seller" ? partyIdentity(input, "seller") : partyIdentity(input, "buyer");
      return `- ${roleLabel(s.role)}: ${s.signerLabel}${identity} (بيان: ${signatureMethodLabel(s.signatureType)}) بتاريخ ${formatContractDate(s.createdAt)}`;
    });

  const witnessLines = (input.witnesses ?? [])
    .slice(0, 2)
    .map((w, i) => `- شهادة الشاهد ${i === 0 ? "الأول" : "الثاني"}: ${w.fullName}${witnessIdentity(w)}${w.signed ? "  (وقّع إلكترونيًا)" : "  (بانتظار التوقيع)"}`);

  const lawyerLines = ordered
    .filter((s) => s.role === "lawyer")
    .map((s) => `- توقيع الموثِّق القانوني: ${s.signerLabel} (بيان: ${signatureMethodLabel(s.signatureType)}) بتاريخ ${formatContractDate(s.createdAt)}`);

  return [...partyLines, ...witnessLines, ...lawyerLines];
}

/**
 * تولّد نص العقد النهائي الكامل (بما فيه صندوق الإمضاءات النصي) — يُستخدم
 * للنسخ الاحتياطي؛ العرض المرئي في الشاشة يستخدم buildContractBody + شبكة
 * التواقيع، ومخرجات PDF/الطباعة تستخدم buildContractHtml (بصور التواقيع).
 */
export function buildContractText(input: ContractBuildInput): string {
  const family = contractFamily(input.listing.propertyType);
  const clauses = buildClauses(input, family);
  const sigBlock =
    input.signatures.length === 0 && (input.witnesses ?? []).length === 0
      ? "في انتظار اكتمال توقيعات الأطراف والشهود."
      : signatureTextLines(input).join("\n");
  return [...contractHeader(input), ...clauses, "", sigBlock, "", ...contractTail(input)].join("\n");
}

function safeSvgPath(path: string | null | undefined): string {
  const p = (path ?? "").trim();
  if (!p) return "";
  return /^[A-Za-z0-9.,+\-\s()]+$/.test(p) ? p : "";
}

/**
 * يحسب viewBox مناسبًا لمسار التوقيع المرسوم (M/L x,y) من إحداثياته الفعلية
 * مع هامش — فيُعرض التوقيع كاملًا بأي مقاس لوحة دون تشويه/قصّ.
 */
export function pathToViewBox(path: string): string {
  const pts: Array<[number, number]> = [];
  const re = /[ML]\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path)) !== null) pts.push([parseFloat(m[1]), parseFloat(m[2])]);
  if (pts.length === 0) return "0 0 100 40";
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = 6;
  return `${minX - pad} ${minY - pad} ${Math.max(maxX - minX, 1) + pad * 2} ${Math.max(maxY - minY, 1) + pad * 2}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function isRenderableUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && /^(https?:|data:image)/i.test(url);
}

export type ContractSignatureBoxKind = "svg" | "img" | "typed" | "pending";

/**
 * وصف خانة توقيع واحدة — مصدر اشتقاق واحد يستعمله عرض الشاشة (native) ومستند
 * HTML (طباعة/مشاركة/تنزيل) فلا تتباعد النسختان.
 */
export interface ContractSignatureBox {
  key: string;
  title: string;
  name: string;
  idLine: string | null;
  kind: ContractSignatureBoxKind;
  /** مسار SVG (kind="svg"). */
  path?: string;
  /** رابط صورة موقّعة (kind="img"). */
  url?: string;
  /** نص الإمضاء المطبوع (kind="typed"). */
  typed?: string;
  date?: string | null;
}

/** يشتق خانات التواقيع المطلوبة بالترتيب: البائع، المشتري، شاهدان، الموثّق. */
export function buildContractSignatureBoxes(input: ContractBuildInput): ContractSignatureBox[] {
  const boxes: ContractSignatureBox[] = [];
  const sigFor = (role: ContractSignature["role"]): ContractSignature | null =>
    input.signatures.find((s) => s.role === role) ?? null;

  const addParty = (role: "seller" | "buyer") => {
    const sig = sigFor(role);
    const idn = identityFor(input, role);
    const masked = role === "seller" ? input.sellerIdLabel : input.buyerIdLabel;
    const number = idn?.idNumber ?? masked ?? null;
    const name =
      sig?.signerLabel ??
      (role === "seller" ? input.sellerLegalName ?? input.seller?.fullName : input.buyerLegalName ?? input.buyer?.fullName) ??
      (role === "seller" ? "البائع" : "المشتري");
    const kind: ContractSignatureBoxKind = !sig ? "pending" : sig.signatureType === "drawing" ? "svg" : "typed";
    boxes.push({
      key: role,
      title: roleLabel(role),
      name,
      idLine: number ? `${idTypeLabel(idn?.idType)} رقم: ${number}` : null,
      kind,
      path: kind === "svg" ? safeSvgPath(sig!.signatureData) : undefined,
      typed: sig?.signerLabel,
      date: sig ? formatContractDate(sig.createdAt) : null,
    });
  };
  addParty("seller");
  addParty("buyer");

  (input.witnesses ?? []).slice(0, 2).forEach((w, i) => {
    const kind: ContractSignatureBoxKind = !w.signed ? "pending" : isRenderableUrl(w.signatureUrl) ? "img" : "typed";
    boxes.push({
      key: `w${i}`,
      title: `شهادة الشاهد ${i === 0 ? "الأول" : "الثاني"}`,
      name: w.fullName,
      idLine: w.idNumberMasked ? `${idTypeLabel(w.idType)} رقم: ${w.idNumberMasked}` : null,
      kind,
      url: kind === "img" ? String(w.signatureUrl) : undefined,
      typed: w.fullName,
      date: null,
    });
  });

  input.signatures
    .filter((s) => s.role === "lawyer")
    .forEach((s, i) => {
      const kind: ContractSignatureBoxKind = s.signatureType === "drawing" ? "svg" : "typed";
      boxes.push({
        key: `l${i}`,
        title: "الموثِّق القانوني (المحامي المُعيَّن)",
        name: s.signerLabel,
        idLine: null,
        kind,
        path: kind === "svg" ? safeSvgPath(s.signatureData) : undefined,
        typed: s.signerLabel,
        date: formatContractDate(s.createdAt),
      });
    });

  return boxes;
}

function sigBoxHtml(box: ContractSignatureBox): string {
  let image: string;
  if (box.kind === "img" && box.url) {
    image = `<img src="${escapeHtml(box.url)}" alt="توقيع"/>`;
  } else if (box.kind === "svg" && box.path) {
    image = `<svg viewBox="${pathToViewBox(box.path)}" width="100%" height="64" preserveAspectRatio="xMidYMid meet"><path d="${escapeHtml(box.path)}" fill="none" stroke="#1B3A4B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  } else if (box.kind === "typed" && box.typed) {
    image = `<span class="typedSig">${escapeHtml(box.typed)}</span>`;
  } else {
    image = `<span class="pending">(بانتظار التوقيع)</span>`;
  }
  return [
    `<div class="sigBox">`,
    `<h3>${escapeHtml(box.title)}</h3>`,
    `<div class="sigName">${escapeHtml(box.name)}</div>`,
    box.idLine ? `<div class="sigId">${escapeHtml(box.idLine)}</div>` : "",
    `<div class="sigImg">${image}</div>`,
    box.date ? `<div class="sigDate">${escapeHtml(box.date)}</div>` : "",
    `</div>`,
  ].join("");
}

/**
 * يبني مستند العقد بصيغة HTML كاملة (RTL، مقاس A4) تتضمن خانات التواقيع
 * بالصور الفعلية: المسار المرسوم للأطراف/الموثّق، وصورة توقيع الشاهد (رابط
 * موقّع)، مع بيانات الهوية (النوع + الرقم) بلا صور البطاقات. يُستخدم للطباعة/
 * مشاركة PDF/التنزيل؛ أما العرض على الشاشة فيُبنى من نفس الخانات عبر
 * buildContractSignatureBoxes.
 */
export function buildContractHtml(input: ContractBuildInput): string {
  const { listing } = input;
  const title = listing.purpose === "sale" ? "عقد بيــع" : "عقد إيجــار";
  const clauses = buildClauses(input, contractFamily(listing.propertyType));
  const fingerprint = contractFingerprint(input.deal.id, input.generatedAt);

  const clausesHtml = clauses
    .filter((line) => line.trim().length > 0)
    .map((line) => `<p class="clause">${escapeHtml(line)}</p>`)
    .join("");

  const grid = buildContractSignatureBoxes(input).map(sigBoxHtml).join("");

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
<title>${escapeHtml(title)} — سوق العقار الموحد</title>
<style>
@page { size: A4; margin: 16mm; }
body { font-family: 'Segoe UI', Tahoma, sans-serif; color:#1B3A4B; background:#fff; padding:16px; line-height:1.9; direction:rtl; }
h1 { font-size:20px; text-align:center; margin:2px 0; }
.meta { color:#5b6b75; font-size:12px; text-align:center; margin-bottom:12px; }
.clause { white-space:pre-wrap; font-size:13.5px; margin:6px 0; }
.sigTitle { text-align:center; font-size:15px; font-weight:700; margin:18px 0 8px; }
.sigGrid { display:flex; flex-wrap:wrap; gap:12px; }
.sigBox { flex:1 1 44%; min-width:210px; border:1px solid #cfd8dc; border-radius:8px; padding:10px; page-break-inside:avoid; }
.sigBox h3 { margin:0 0 4px; font-size:14px; color:#37474f; }
.sigName { font-size:13px; font-weight:700; }
.sigId { font-size:12px; color:#37474f; margin:2px 0 6px; }
.sigImg { height:72px; display:flex; align-items:center; justify-content:center; }
.sigImg img, .sigImg svg { max-height:72px; max-width:100%; }
.typedSig { font-family:'Segoe Script','Brush Script MT','URW Chancery L',cursive; font-size:26px; color:#1B3A4B; }
.pending { color:#90a4ae; font-size:12px; }
.sigDate { font-size:11px; color:#78909c; margin-top:4px; }
.footer { margin-top:16px; font-size:12.5px; color:#455a64; }
.fingerprint { margin-top:10px; font-size:10.5px; color:#546e7a; text-align:center; letter-spacing:0.4px; }
.wmLayer { position:fixed; top:0; left:0; width:100%; height:100%; z-index:9999; pointer-events:none; overflow:hidden; }
.wmText { position:absolute; top:-20%; left:-20%; width:140%; height:140%; font-size:26px; font-weight:800; color:rgba(27,58,75,0.09); transform:rotate(-28deg); }
.wmRow { white-space:nowrap; margin:64px 0; }
.wmCell { display:inline-block; margin-right:56px; }
</style></head><body>
<div class="wmLayer"><div class="wmText">${Array.from({ length: 12 }, () => `<div class="wmRow">${Array.from({ length: 4 }, () => `<span class="wmCell">${escapeHtml(fingerprint)}</span>`).join("")}</div>`).join("")}</div></div>
<h1>${escapeHtml(title)} بالتوقيع الإلكتروني</h1>
<div class="meta">سوق العقار الموحد (عقاري) · مرجع الصفقة: ${escapeHtml(input.deal.id)} · تاريخ الاتفاق: ${escapeHtml(formatContractDate(input.deal.createdAt))}</div>
${clausesHtml}
<div class="sigTitle">خانات التواقيع — الأطراف والشهود والموثِّق</div>
<div class="sigGrid">${grid}</div>
<div class="footer">${contractTail(input).map((l) => escapeHtml(l)).join("<br/>")}</div>
<div class="fingerprint">بصمة المستند المُصدَّر: ${escapeHtml(fingerprint)} — نسخة مُتتبَّعة صادرة من منصّة عقاري.</div>
</body></html>`;
}
