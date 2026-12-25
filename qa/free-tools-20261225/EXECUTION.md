# تنفيذ خطة Maestro + Appium (2026-12-25)

- Maestro أولًا: تدفقات 01-04 القائمة + 05-role-screens + 06-staff-admin-readonly موصولة في qa-shard.sh لكل دور، والإدارة قراءة فقط للكادر.
- Appium ثانيًا لسد الثغرات: qa/appium/appium_fallback.py (حارس QA_ENV=staging، قائمة منع مال/توقيع/حذف، بلا رؤية خارجية)، يعمل فقط عند APPIUM_FALLBACK=1 وخادم Appium محلي/CI.
- المصفوفة: qa/matrix/MATRIX.csv وMATRIX.md مولدة من المصدر، 537 موقع ضغط، 60 ممنوعة، كلها NOT TESTED حتى ضغط فعلي.
- Revyl: لم يُنشأ حساب ولم يُرفع بناء؛ الخطوة في REVYL_STEP.md بانتظار احمد.
- لا تعديل تطبيق، لا مكتبات جديدة، لا أسرار، لا مال حقيقي. الاختبار الحاسم يبقى على النسخة النهائية التي ستُرفع Google Play.
