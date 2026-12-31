# كوكب U — النموذج الأولي المهيأ للبناء والتشغيل والنشر

هذه أول شريحة عملية من **Planet U**، مهيأة للبناء والتشغيل المحلي ثم النشر بعد إعداد البيئة، كتطبيق ويب تقدمي (PWA)، من دون Unity أو Unreal أو أي محرك ألعاب. الرسم يتم مباشرةً بواسطة Canvas 2D، والحركة والاقتصاد وجلسة الشق تُحسم على خادم Node.js مستقل.

> **الحالة بصدق:** الحزمة مصدر MVP منظم ومهيأ للبناء والتشغيل محلياً عند تثبيت الاعتماديات وإعداد PostgreSQL. اجتازت اختبارات الملفات والواجهة الثابتة الموجودة ضمن الحزمة، لكن لم يُنفذ تشغيل تكاملي فعلي لـ PostgreSQL أو Docker داخل بيئة الإنشاء الحالية. ليست لعبة MMO مكتملة أو جاهزة تجارياً بعد. لا يوجد حالياً طيران أو قتال جوي أو دناجن أو تحالفات مكتملة أو تحصيل أموال حقيقية. يلزم تشغيل اختبارات الحمل والأمان على خادم فعلي قبل فتحها للجمهور.

## ما يعمل في النموذج الأولي

- تطبيق عربي RTL قابل للتثبيت كتطبيق PWA بعد نشره عبر HTTPS.
- إنشاء حساب وتسجيل دخول بكلمات مرور مشتقة عبر `scrypt`، وجلسة `HttpOnly`.
- خريطة 1×1 كم مرسومة برمجياً باستخدام Canvas 2D، بلا محرك.
- حركة مرجعية من الخادم عبر WebSocket؛ العميل يرسل اتجاه الحركة فقط، ولا يرسل إحداثيات أو سرعة موثوقة.
- خادم عالم مستقل يسجل نفسه في `world_instances` ويعلن سعته ونقطة اتصاله.
- دليل محتوى بصري/سمعي وسيناريوهات، مع شخصيات NPC متحركة وحالات شق متزامنة من الخادم.
- كتالوج حزم محتوى مقفلة لكل خادم؛ تُفتح تلقائياً داخل معاملة تسجيل الخادم الجديد وبشكل idempotent.
- مؤثرات صوتية إجرائية قصيرة عبر Web Audio API مع زر كتم/تشغيل؛ ملفات الموسيقى والأصول الإنتاجية موصوفة ولم تُرفق كحزمة صوت نهائية بعد.
- عتبة الشق الكمي: بدء جلسة، رمز عشوائي، تخزين hash، تحقق ثابت الزمن، مدة دنيا، مطالبة مقفلة، `claimKey` فريد ومكافأة يحسبها الخادم.
- محفظة بثلاث عملات وسجل `economy_ledger`.
- متجر مظاهر تجميلية بعملة اللعب فقط؛ لا تمنح المظاهر قوة أو أفضلية قتالية.
- لقطات اقتصاد دورية كل 15 دقيقة مع تهدئة `smoothed_sink_factor`.
- توزيع عوائد الإقليم عبر دالة PostgreSQL ثابتة 40/35/15/10، مع سجل إيراد ومكافحة التكرار.
- مخططات أولية للتحالفات والخزائن وسجل التحويلات مع قفل الخزائن بترتيب UUID ثابت.

## البنية

```text
Mobile / Desktop PWA
  ├── HTTPS → API Service (accounts, wallet, store, server directory)
  │                 └── PostgreSQL
  └── WSS   → Independent World Server (movement, presence, rift sessions)
                    └── PostgreSQL
```

**الخوادم المستقلة من البداية:** API منفصل عن خادم العالم. كل World Server عملية مستقلة، لها `server_id` و`region_id` و`WORLD_PUBLIC_WS_URL` وسعة مستقلة، وتسجل heartbeat في قاعدة البيانات. يمكن تشغيل عدة خوادم عالم من دون تعديل الواجهة. الخادم الذي يعلن `region_id` نفسه يُعامل حالياً كنسخة/Shard مستقلة من المنطقة؛ لا توجد مزامنة إحداثيات بين نسخ الخادم في هذه النسخة.

## المتطلبات

- Docker Engine مع Docker Compose Plugin (المسار الأسهل).
- للنمط المحلي دون Docker: Node.js 24 LTS وPostgreSQL 17، ثم `npm install`.
- نشر PWA على الهاتف يتطلب HTTPS وشهادة صالحة. التثبيت على الجهاز يتم من قائمة المتصفح بعد فتح رابط HTTPS.

## تشغيل محلي عبر Docker

1. انسخ ملف البيئة:

   ```bash
   cp .env.example .env
   ```

2. أنشئ أسراراً قوية، وضعها في `.env`:

   ```bash
   openssl rand -base64 48
   openssl rand -hex 24
   ```

   استخدم قيمة `base64` الطويلة لـ `JWT_SECRET`، وقيمة `hex` لكلمة مرور `POSTGRES_PASSWORD` (لتجنب مشاكل ترميز URL)، واجعل كلمة المرور داخل `DATABASE_URL` مطابقة تماماً لقيمة `POSTGRES_PASSWORD`.

3. شغّل الخدمات:

   ```bash
   docker compose up --build -d
   docker compose ps
   ```

4. افتح:

   ```text
   http://localhost:8080
   ```

5. أنشئ حساباً من الواجهة. يبدأ الحساب بـ 50 أصداف اندماج، ويستطيع شراء مظاهر تجميلية أو الوصول إلى عتبة الشق بعد السير إليها.

## التشغيل دون Docker

بعد توفير PostgreSQL وإنشاء قاعدة البيانات:

```bash
npm install
npm run build
npm run dev:api
```

وفي طرفية ثانية:

```bash
npm run dev:world
```

قدّم مجلد `apps/web` بواسطة خادم ملفات ثابت، واضبط `WEB_ORIGIN` و`WORLD_PUBLIC_WS_URL` على عنواني الواجهة وخادم WebSocket. نفّذ ملفات `db/migrations` بالترتيب مرة واحدة على قاعدة البيانات.

## إضافة خادم عالم مستقل جديد

1. أنشئ سجل المنطقة في جدول `regions` إذا كانت منطقة جديدة، أو استخدم `starter-1x1` لإنشاء نسخة لعب مستقلة من الشريحة الحالية.
2. شغّل حاوية/عملية World Server منفصلة بقيم فريدة:
   - `WORLD_SERVER_ID=planet-u-rift-02`
   - `WORLD_REGION_ID=starter-1x1`
   - `WORLD_PUBLIC_WS_URL=wss://world-02.example.com/ws`
   - `DATABASE_URL` نفسه أو اتصال قاعدة بيانات مركزي آمن.
   - `JWT_SECRET` نفسه المستخدم لدى API.
3. وجّه اسم النطاق `world-02.example.com` إلى الحاوية/الخادم الجديد عبر Reverse Proxy يدعم WebSocket وTLS.
4. بعد نجاح تسجيل الخادم، ينفذ `registerServer()` فتح جميع حزم المحتوى المفعّلة ذات `unlock_on_server_registration = TRUE` في `world_server_content_unlocks` تلقائياً. المفتاح `(server_id, pack_id)` يمنع التكرار.
5. عندما يظهر الخادم `online` في `world_instances` سيعيده API تلقائياً ضمن قائمة الخوادم المتاحة، ويمكن قراءة الحزم المفتوحة عبر `/api/world/content?serverId=...`.

مثال اختياري لإضافة World Server ثانٍ في Docker Compose موجود في `deploy/extra-world.compose.example.yml`، ومثال Caddy متعدد النطاقات في `deploy/Caddyfile.multi.example`.

> لا تشغّل عمليتين لهما `WORLD_SERVER_ID` نفسه. والخوادم التي تشترك في `region_id` نفسه هي Shards منفصلة حالياً؛ لا توزع لاعبي shard واحد عشوائياً بين خادمين إذا كنت تتوقع أن يروا بعضهم بعضاً.

## النشر على الإنترنت والهاتف

- اشترِ نطاقاً، وجّه سجلات DNS إلى الخادم، وافتح المنافذ 80 و443.
- انسخ `deploy/Caddyfile.production` إلى `deploy/Caddyfile`، وعدّل `SITE_DOMAIN` في `.env`، واستخدم إعدادات HTTPS في Caddy.
- اضبط `WEB_ORIGIN=https://your-domain` و`COOKIE_SECURE=true` و`WORLD_PUBLIC_WS_URL=wss://your-domain/ws`.
- في `docker-compose.yml` بدّل ربط المنفذ العام إلى `80:80` وأضف `443:443` و`443:443/udp` إلى خدمة edge.
- أعد البناء: `docker compose up --build -d`.
- افتح النطاق من الهاتف ثم اختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق» حسب المتصفح.

ملف Compose الحالي مضبوط للتطوير المحلي على `localhost:8080`، وليس إعداد نشر عام آمناً كما هو. لا تنشره قبل تفعيل HTTPS، وتغيير الأسرار، وضبط الجدار الناري والنسخ الاحتياطي.

## التحديثات وقاعدة البيانات

- تحديث التطبيق: اسحب النسخة الجديدة ثم نفّذ `docker compose up --build -d`.
- ملفات `docker-entrypoint-initdb.d` تُنفذ تلقائياً عند إنشاء volume قاعدة البيانات لأول مرة فقط. عند تحديث قاعدة موجودة إلى هذا الإصدار، نفّذ `db/migrations/007_content_unlocks.sql` مرة واحدة قبل تشغيل خوادم العالم الجديدة؛ لا تحذف volume لتطبيق تحديث.
- نسخة احتياطية:

  ```bash
  docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > planet-u-backup.sql
  ```

- لا تنفّذ تغييرات اقتصادية على بيانات الإنتاج دون migration واختبار استرجاع.

## الربح والمتجر

المتجر في هذه النسخة يبيع **مظاهر تجميلية بأصداف داخل اللعبة فقط**. هذا يثبت مساراً اقتصادياً آمناً للزينة، لكنه لا يحقق دخلاً نقدياً. لم تُربط بوابة دفع ولا فواتير أو ضرائب أو استردادات أو Webhooks دفع.

قبل بيع أي منتج بأموال حقيقية، أضف مزود دفع متوافقاً مع بلد شركتك، وتحققاً خادمياً من Webhook وتوقيعه، وسجلاً للطلبات والاسترداد، وسياسة خصوصية وشروط استخدام وإجراءات دعم، ثم اختبر كل ذلك في Sandbox. لا تضع أسرار بوابة الدفع في تطبيق الهاتف أو المتصفح، ولا تمنح العميل حق إضافة رصيد.

## الأمان والاختبار قبل الإطلاق

- ابدأ باختبار 2–5 لاعبين، ثم 20 لاعباً، ثم ارفع الحمل تدريجياً. `WORLD_MAX_PLAYERS` حد ضبط وليس إثبات سعة.
- اختبر إعادة إرسال `rift:complete`، والاتصال المكرر، وانقطاع الخادم أثناء المعاملة، ومحاولات تغيير المواقع والسرعة والمكافآت من أدوات المتصفح.
- راقب CPU/RAM وزمن WebSocket واتصالات PostgreSQL ومعدل الرسائل. لا توجد نتيجة FPS أو سعة إنتاجية مثبتة بعد.
- فعّل مراقبة وتنبيهات ونسخاً احتياطية واختبار استرجاع، وراجع إعدادات TLS وRate Limiting وسياسة الاحتفاظ بالبيانات.
- أجرِ مراجعة أمنية واختبار اختراق قبل فتح الحسابات للجمهور.

## الملفات المرجعية

- `manifest.json`: ترتيب القراءة والثوابت والمحظورات.
- `world/world-overview.md`: قصة العالم والمقياس والرؤية.
- `world/rules-and-lore.md`: القواعد التفصيلية.
- `world/vertical-slice-1x1km-forecast.md`: مسار الشريحة واختبارها.
- `world/content-bible.md`: مواصفات كل صورة وصوت وNPC وسيناريو وحالة للشق.
- `world/content-catalog.json`: كتالوج حزم المحتوى وأصولها ومعرّفاتها.
- `db/migrations`: مخططات قاعدة البيانات والقيود والدوال.
- `src`: خدمات الاقتصاد والجلسات والخزائن وتوزيع عوائد الأقاليم.
- `apps/api`: خدمة الحسابات والمتجر ودليل الخوادم.
- `apps/world-server`: خادم العالم المستقل.
- `apps/web`: واجهة PWA وCanvas 2D.

## نموذج التجربة الغامرة 10D والتوسعة التلقائية (0.4)

- مصطلح 10D يعني عشر طبقات تجربة (بصرية، سمعية، لمسية اختيارية، مكانية، حركة، بيئة، اجتماعية، سردية، تكتيكية، اقتصادية/سيادية)، وليس عشرة أبعاد فيزيائية. راجع `world/content-bible.md`.
- مواصفات الصور والصوت وحركة NPC والسيناريوهات وحالات الشقوق موثقة في `world/content-bible.md` و`world/content-catalog.json`. هذه briefs إنتاجية؛ لا تعني أن كل الأصول النهائية الثنائية قد أُنتجت.
- `db/migrations/008_server_content_autounlock.sql` يضيف trigger في PostgreSQL لفتح كل حزم المحتوى المفعّلة تلقائياً عند إدراج خادم عالم جديد. عملية الفتح idempotent.
- Canvas يكيّف دقة الرسم الداخلي بحسب حجم الشاشة وDPR ومؤشرات قدرة الجهاز، مع حدود محافظة للهواتف الاقتصادية والمتوسطة والقوية.
- بعد تطبيق Migration 008، يجب إعادة بناء PWA بسبب تحديث Service Worker إلى cache v4.

تطبيق migrations من 001 إلى 008 بالترتيب قبل تشغيل خوادم العالم.


## ربط Neon (قاعدة سحابية)

الكود الحالي يستخدم `pg` عبر `DATABASE_URL` من جهة الخادم؛ لا يحتاج المتصفح إلى اتصال مباشر بقاعدة البيانات. لربطه بـ Neon:

1. من لوحة Neon افتح فرع `production` وقاعدة `neondb`، ثم انسخ **Pooled connection string** من زر Connect. استخدم اتصالاً مشفراً (`sslmode=require`).
2. ضع القيمة في إعدادات الأسرار/متغيرات البيئة لخدمتي **API** و**World Server** باسم `DATABASE_URL`. لا تضعها في `apps/web` ولا في `main.js` ولا ترسلها في المحادثات.
3. نفّذ ملفات `db/migrations/001_core.sql` إلى `008_server_content_autounlock.sql` بالترتيب على قاعدة `neondb`. هذه ملفات مخطط التطبيق الحالية؛ جداول `game_worlds` و`game_players` و`player_world_state` و`npc_profiles` و`npc_memories` و`world_events` الموجودة مسبقاً لا تستبدل جداول الحسابات والاقتصاد التي يتطلبها هذا الإصدار.
4. بعد ضبط `DATABASE_URL` شغّل `npm run db:check`. سيختبر الاتصال ويعرض أسماء الجداول الناقصة فقط، ولا يطبع بيانات الاتصال.
5. شغّل `npm run build` ثم API وWorld Server. تحقق من `GET /api/health` ومن ظهور خادم العالم بحالة `online`.

**مهم:** لا تشغّل migrations على قاعدة إنتاج تحتوي بيانات قبل أخذ نسخة احتياطية ومراجعة التغييرات. ملفات migrations في هذا المشروع تضيف جداول ودوال وفهارس؛ لا تحذف جداول Neon الحالية. هذا الربط لا يفعّل بعد ذاكرة NPC طويلة الأمد تلقائياً؛ يحتاج ذلك إلى طبقة خدمة إضافية تستعمل جداول `npc_profiles` و`npc_memories` و`world_events`.

## Character presentation update (0.4.2)

- The browser renderer now draws articulated humanoid characters with separate head, torso, arms and legs, alternating walk/run cycles, idle breathing, role-specific outfits and nameplates.
- Ambient NPCs include role/personality metadata and can be approached and spoken to with `E` (or the mobile interaction control). Dialogue is shown above the character.
- When the player enables sound, dialogue uses the device/browser speech synthesis voice in the player's browser language where available. This is synthesized TTS, not studio-recorded character voice acting; available voices depend on the Android/browser installation.
- Added a cinematic character-cast key art image at `apps/web/assets/planet-u-character-cast.png`.
- This update improves the existing 2D canvas prototype. It does not yet convert the project into a photorealistic 3D game or provide motion-captured 3D rigs, facial blendshapes, or recorded voice assets.


## Android package (0.4.3)
راجع `ANDROID-README.md` لبناء تطبيق Android التجريبي عبر GitHub Actions. يتطلب التطبيق عنوان HTTPS منشوراً للواجهة والخدمات؛ هذه الحزمة لا تشغّل الخوادم أو قاعدة البيانات داخل الهاتف.
