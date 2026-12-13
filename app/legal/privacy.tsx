import React from "react";
import { LegalDoc } from "../../src/components/LegalDoc";
import { PRIVACY_INTRO, PRIVACY_SECTIONS } from "../../src/lib/legal";
import { useT } from "../../src/lib/i18n";

export default function PrivacyPolicyScreen() {
  const t = useT();
  return <LegalDoc title={t("profile.privacyPolicy")} intro={PRIVACY_INTRO} sections={PRIVACY_SECTIONS} />;
}