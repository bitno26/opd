<h1 align="center" dir="rtl">تحويل ملفات pdf إلى word بإستخدام OCR</h1>
<p align="center"><strong>Convert PDF to Word Using OCR</strong></p>

<p dir="rtl">حوّل ملفات PDF النصية والممسوحة والصور إلى مستندات Word قابلة للتحرير. بعد تنزيل الحزمة، تعمل الأداة داخل متصفحك دون اتصال بالإنترنت أو تثبيت برامج، وتبقى ملفاتك على جهازك.</p>

Convert text PDFs, scanned PDFs, and images to editable Word documents. After downloading the package, the tool runs offline in your browser without installation. Your files stay on your computer.

| دليل الاستخدام / User guide | حزمة التشغيل / Offline package |
| --- | --- |
| [دليل PDF مصوّر · Illustrated PDF guide](./OCR-PDF2DOCX-User-Guide.pdf) | [تنزيل ZIP · Download ZIP](https://github.com/bitno26/OCR-PDF2DOCX/releases/download/v1.0.0/OCR-PDF2DOCX-offline.zip) · [صفحة الإصدار · Release page](https://github.com/bitno26/OCR-PDF2DOCX/releases/tag/v1.0.0) |

## 1. نزّل الحزمة وافتحها / Download and open

<ol dir="rtl">
  <li>سجّل الدخول بحساب لديه صلاحية الوصول إلى المستودع، ونزّل <code dir="ltr">OCR-PDF2DOCX-offline.zip</code>.</li>
  <li>فك ضغط الأرشيف بالكامل، ثم افتح مجلد <code dir="ltr">EasyOCR-Browser</code>.</li>
  <li>افتح <code dir="ltr">Open.html</code> في Brave أو Chrome أو Edge، واترك مجلد <code dir="ltr">assets</code> بجواره.</li>
</ol>

1. Sign in to GitHub with access to the repository and download `OCR-PDF2DOCX-offline.zip`.
2. Extract the full ZIP and open the `EasyOCR-Browser` folder.
3. Open `Open.html` in Brave, Chrome, or Edge. Keep `assets` alongside it.

## 2. أضف الملفات وابدأ التحويل / Add files and convert

<ol dir="rtl">
  <li>اضغط <strong>اختيار الملفات</strong> أو اسحب ملفاتك إلى الواجهة. الصيغ المدعومة هي <bdi dir="ltr">PDF, JPG, PNG, WEBP, TIFF, BMP</bdi>.</li>
  <li>اترك طريقة التحويل على <strong>تلقائي</strong> لمعظم الملفات. يقرأ هذا الوضع طبقة النص الصالحة في PDF ويستخدم EasyOCR للمسح الضوئي والصور.</li>
  <li>اختر لغة المستند، ثم اضغط <strong>تحويل إلى Word</strong>. قد يستغرق أول تحويل ضوئي وقتًا أطول لتحميل النموذج محليًا.</li>
</ol>

1. Click **Select files** or drag files into the window. Supported formats are PDF, JPG, PNG, WEBP, TIFF, and BMP.
2. Use **Automatic** for most files. It reads a usable PDF text layer and uses EasyOCR for scans and images.
3. Choose the document language and click **Convert to Word**. The first OCR job may take longer while the browser loads the model locally.

| طريقة التحويل / Mode | متى تستخدمها / When to use it |
| --- | --- |
| تلقائي · Automatic | معظم الملفات، ومنها ملفات PDF المختلطة · Most files, including mixed PDFs |
| استخراج نص PDF فقط · PDF text only | ملفات PDF ذات النص القابل للتحديد · PDFs with selectable text |
| EasyOCR لكل صفحة · EasyOCR for every page | عندما تحتوي طبقة النص على حروف غير مقروءة أو محتوى ناقص · When a PDF text layer is garbled or incomplete |

## 3. راجع النص واحفظه بصيغة Word / Review and save Word

<ol dir="rtl">
  <li>راجع النص وعدّله في مربع <strong>معاينة النص</strong>. إذا أضفت عدة ملفات، اضغط <strong>معاينة</strong> بجانب الملف المطلوب.</li>
  <li>افتح <strong>عرض صورة الأصل</strong> واختر صفحة المصدر أو اضغط <strong>تكبير الأصل</strong> للتحقق من التواريخ والأسماء والأرقام.</li>
  <li>اضغط <strong>تنزيل Word</strong> لحفظ النص بعد مراجعته في ملف <code dir="ltr">.docx</code> قابل للتحرير.</li>
</ol>

1. Check and edit the text in the single **Text preview** box. If you added several files, click **Preview** beside the file you want.
2. Open **Show original image** and select a source page or use **Enlarge original** to verify dates, names, and numbers.
3. Click **Download Word** to save the reviewed text as an editable `.docx` file.

<p dir="rtl"><strong>إذا أخطأ التعرّف في قراءة المسح</strong>، طابق التصحيح مع الأصل. جرّب مسحًا مستقيمًا وواضح التباين، أو فعّل <strong>تحسين التعرف</strong> من <strong>إعدادات متقدمة</strong> وأعد التحويل.</p>

**If OCR misreads a scan**, confirm the correction against the original. Try a straight, high-contrast scan or turn on **Improve recognition** in **Advanced settings** and convert again.

<details>
<summary><strong>البناء من المصدر / Build from source</strong></summary>

<p dir="rtl">خطوات البناء التالية للمطوّرين. استخدم إصدارًا حديثًا من Node.js وبيئة Python تضم EasyOCR 1.7.2 والإصدارات المتوافقة من PyTorch وONNX وONNX Runtime وONNX Script. ضع أوزان EasyOCR الرسمية في مجلد <code dir="ltr">weights</code>.</p>

The build requires Node.js and a Python environment with `easyocr==1.7.2`, `torch`, `onnx`, `onnxruntime`, and `onnxscript` at compatible versions. Put the official model weights in `weights/`.

- `craft_mlt_25k.pth`
- `arabic.pth`
- `english_g2.pth`
- `latin_g2.pth`

[روابط الأوزان في إعدادات EasyOCR · Model downloads in the EasyOCR configuration](https://github.com/JaidedAI/EasyOCR/blob/v1.7.2/easyocr/config.py)

```sh
npm ci
python scripts/export_easyocr.py --weights weights --output models
node scripts/build.mjs models dist/EasyOCR-Browser
```

<p dir="rtl">يقارن المصدّر نتائج ONNX مع PyTorch قبل بناء الحزمة. تعمل نماذج EasyOCR عبر ONNX Runtime Web وWebAssembly داخل المتصفح. يتضمن الناتج ملفات التشغيل المحلية والتراخيص. لتوزيعه، اضغط مجلد البناء كاملًا.</p>

The exporter compares ONNX and PyTorch outputs before packaging. EasyOCR models run through ONNX Runtime Web and WebAssembly in the browser. The build includes the local files and licenses. Distribute the complete build folder as a ZIP archive.

</details>
