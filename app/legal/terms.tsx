import React from "react";
import { LegalDoc } from "../../src/components/LegalDoc";
import { TERMS_INTRO, TERMS_SECTIONS } from "../../src/lib/legal";
import { useT } from "../../src/lib/i18n";

export default function TermsAndConditionsScreen() {
  const t = useT();
  return <LegalDoc title={t("profile.terms")} intro={TERMS_INTRO} sections={TERMS_SECTIONS} />;
}