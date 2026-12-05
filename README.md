# محوّل EasyOCR داخل المتصفح

يعمل التحويل من صفحة `Open.html` في متصفح حديث. تتضمن الحزمة المكتبات ومحرك WebAssembly ونماذج EasyOCR، وتقرأ الملفات من الجهاز وتحفظ Word عليه. يدعم PDF وJPEG وPNG وWEBP وBMP وTIFF.

صفحات PDF النصية تُقرأ من طبقة النص أولًا في الوضع التلقائي. تُعالج الصور والصفحات الممسوحة باستخدام CRAFT ثم نموذج التعرّف المحدد. يمكنك تعديل النص في مربع واحد، وعرض صورة الصفحة الأصلية من الواجهة، وتنزيل النص المعدّل إلى DOCX.

## استخدام الحزمة الجاهزة

نزّل `easyocr-word-browser-offline.zip` من قسم **Releases** في GitHub. فك الضغط بالكامل، واترك مجلد `assets` بجوار `Open.html`. افتح الصفحة بالنقر المزدوج في Chrome أو Edge. تعمل الحزمة دون اتصال أو تثبيت أدوات أو تشغيل خادم. قد يستغرق تحميل نموذج EasyOCR محليًا داخل المتصفح بعض الوقت عند أول تحويل ضوئي.

## بناؤها من المصدر

الأدوات في هذا القسم مطلوبة على جهاز البناء فقط. استخدم Node.js حديثًا وبيئة Python بإصدارات `easyocr==1.7.2` و`torch` و`onnx` و`onnxruntime` و`onnxscript` المتوافقة. ضع أوزان EasyOCR الرسمية في مجلد `weights`، وهي `craft_mlt_25k.pth` و`arabic.pth` و`english_g2.pth` و`latin_g2.pth`. يوجد سجل الأوزان وروابطها في [إعدادات EasyOCR](https://github.com/JaidedAI/EasyOCR/blob/v1.7.2/easyocr/config.py).

```sh
npm ci
python scripts/export_easyocr.py --weights weights --output models
node scripts/build.mjs models dist/EasyOCR-Browser
```

يُقارن مصدّر ONNX نتائج الخرائط ودرجات التعرّف بمخرجات PyTorch قبل إنشاء الحزمة. تستعمل الأداة عاملًا منفصلًا للتعرّف الضوئي ومحرك ONNX Runtime Web على المعالج.

تجمّع خطوة البناء الأصول الكبيرة في ملفات JavaScript محلية صغيرة لتُقرأ من سياق `file://`، وتضع ملفات التراخيص في `licenses`. للمشاركة دون استضافة، وزّع مجلد البناء كاملًا كأرشيف ZIP.
