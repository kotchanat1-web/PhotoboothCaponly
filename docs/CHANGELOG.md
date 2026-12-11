# CHANGELOG — Photobooth

> รายการใหม่อยู่บนสุด (RULES หัวข้อ 11)

### CHG-056 | 2026-12-11 | รูปหมู่: จับจุดหน้าคนที่อยู่กลางภาพตัด ไม่ใช่หน้าที่ใหญ่สุด
- คำขอ: User ส่งรูปคู่ชาย-หญิงหน้าชิดกัน และรูปเซลฟี่กลางคืน ให้จำลองการแต่ง
- อ้างอิง: DEC-057
- สาเหตุ: main ตัดภาพรอบหน้าทีละคน แต่ `findMesh` เลือก "หน้าที่ใหญ่สุด" ในภาพตัด — รูปที่หน้าชิดกัน หน้าคนข้าง ๆ ที่ติดขอบใหญ่กว่า จึงได้จุดของอีกคน (คนหนึ่งถูกแต่งซ้ำ อีกคนไม่ถูกแต่ง)
- แก้: `renderer/src/landmarks/worker.ts` เลือกหน้าที่จุดกลางใกล้กลางภาพตัดที่สุด
- ทดสอบ: รูปคู่ — ได้จุดหน้าผู้หญิงถูกคน แต่ง 50% / 100% ทั้งสองคนไม่มีรอยขาด ✅; เซลฟี่กลางคืนแสงไฟส้ม แต่งได้เป็นธรรมชาติ ✅; 359 tests ผ่าน, typecheck ผ่าน (รูปไม่อยู่ใน repo)
- ⏳ ยังไม่ได้ทดสอบ: ทั้งเส้นจริงตอนพรีวิว/พิมพ์, รูปหมู่ 3 คนขึ้นไป, หน้าเล็กในรูปไกล
- อนุมัติโดย: User

### CHG-055 | 2026-12-11 | จุดบนหน้าในหน้าต่างซ่อน: เลิกใช้ `<img>.decode()` ที่ค้างตลอดเมื่อหน้าต่างไม่แสดง
- คำขอ: User ส่งรูปหน้าเอียงยิ้มกลางแจ้ง "ถ้าเป็นการหันข้างจับได้อยู่มั้ย"
- อ้างอิง: DEC-057
- สาเหตุ: `img.decode()` ไม่จบเลยเมื่อหน้าเป็น hidden — หน้าต่างจับจุดของจริงสร้างแบบ `show: false` จึงจะค้าง 20 วินาทีต่อหน้าแล้วไม่แต่ง (ที่ทดสอบผ่านรอบก่อนเพราะหน้าต่างหลักตอนนั้นแสดงอยู่)
- แก้: `renderer/src/landmarks/worker.ts` ใช้ `fetch` + `createImageBitmap`; `landmarks.html` ให้ fetch `data:` ได้ (ใช้ทดสอบ)
- ทดสอบ: หน้าที่ซ่อนอยู่หาจุดได้ ✅; รูปหน้าเอียงเล็กน้อย ยิ้มเห็นฟัน แสงแดด จับจุดได้ครบ แต่ง 50% / 100% ไม่มีรอยขาด ✅ (รูปไม่อยู่ใน repo)
- ⏳ ยังไม่ได้ทดสอบ: ทั้งเส้นจริงตอนพรีวิว/พิมพ์ (หน้าต่างซ่อน + `booth://landmarks/`), หน้าหันข้างมาก (> ~45°)
- อนุมัติโดย: User

### CHG-054 | 2026-12-11 | แก้หน้าเรียวทำหูและคอขาด + ลดผิวอุ่น
- คำขอ: User ส่งรูปหน้าตรง "จำลองภาพดูสิ ว่าหลังผ่าน software เป็นไง"
- อ้างอิง: DEC-057
- สาเหตุ: หน้าเรียวดึงทีละจุด 12 ครั้ง จุดที่อยู่ใกล้กันบวกระยะซ้อนกัน (กรามขยับ ~40 px แทน ~13 px) หูและคอขาดเป็นขั้น — รูปทดสอบรอบแรกเป็นเว็บแคมหน้าเล็กจึงไม่เห็น
- แก้: `main/edit/beauty.ts` หน้าเรียวเป็นสนามเดียว เฉลี่ยการขยับของจุดที่วงซ้อนกัน (ไม่บวก) รัศมี 30% ของหน้า; ผิวสีสุขภาพดีอ่อนลง (r +7, sat 7%); เทสต์กันการบวกซ้อน
- ทดสอบ: 359/359 ✅; รูปหน้าตรงของ User ที่ 50% / 100% ไม่มีรอยขาด ✅ (ไฟล์รูปไม่อยู่ใน repo)
- อนุมัติโดย: User

### CHG-053 | 2026-12-11 | หน้าเรียว ตาโต แต่งหน้า ผิวสีสุขภาพดี (MediaPipe)
- คำขอ: "มี software ช่วยบีบหน้าให้เล็กลงมั้ย ... โหมดแต่งหน้าช่วยให้ดูธรรมชาติหน้ามีสีสัน" → "เลือก 3"
- อ้างอิง: DEC-057
- ไฟล์ที่สร้างใหม่: `main/edit/beauty.ts`, `main/edit/landmarks.ts`, `renderer/landmarks.html`, `renderer/src/landmarks/worker.ts`, `scripts/get-mediapipe.mjs`, `tests/beauty.test.ts`
- ไฟล์ที่แก้: `shared/edit.ts` (`Beauty`), `main/edit/editor.ts` (ใช้ beauty ก่อนหน้าเนียน, พรีวิวแยกตามค่า), `main/booth.ts` (หน้าต่างซ่อน, `booth://mediapipe/`, `booth://landmarks/`, ตั้งค่า), `main/config.ts` + `config/default.json` (`edit.beauty`), `shared/kiosk.ts`, `settings/SettingsApp.tsx`, `electron.vite.config.mts` (หน้า landmarks), `package.json` (@mediapipe/tasks-vision 1.3.0, extraResources, `get:mediapipe`), `installer/THIRD-PARTY.txt`, docs/EDITING.md, docs/INSTALLER.md
- ทดสอบ: 358/358 ✅, `tsc` ✅; MediaPipe โหลดในโปรแกรมได้ (ผ่าน `booth://mediapipe/`, 0.2 วินาที) และหาจุดบนหน้ารูปจริงได้ ✅; ภาพก่อน-หลังที่ 50%/100% ดูธรรมชาติหลังลดลิป/บลัช ✅
- ⏳ ยังไม่ได้ทดสอบ: ทางจริงทั้งเส้น (หน้าต่างซ่อน + `booth://landmarks/` ตอนพรีวิว/พิมพ์), รูปกลุ่ม, รูปจาก DSLR ความละเอียดเต็ม, ตัวติดตั้งที่มีไฟล์ mediapipe
- อนุมัติโดย: User

### CHG-052 | 2026-12-11 | Preview กล้อง + หน้าใส/ลบสิวในหน้าต่างตั้งค่า + แก้โปรแกรมค้างตอนปิด
- คำขอ: "มีโหมดเปิด preview กล้องด้วย", "ตั้งค่าหน้าใส กับ ลบ สิวตรงนี้ ใช้การตั้งค่านี้กับทุกรูปที่ถ่ายด้วยโหมด kiosk"
- อ้างอิง: DEC-055, DEC-056
- ไฟล์ที่แก้: `settings/SettingsApp.tsx` (ปุ่มเปิดภาพกล้อง, ส่วนแต่งรูป), `settings.css`, `shared/kiosk.ts` (`edit`), `main/booth.ts` (settings get/save `edit.*` ใช้ทันที; will-quit ปิดไฟเสร็จแล้ว `app.exit(0)`)
- สาเหตุโปรแกรมค้าง: ปิดจากภายนอก (CDP `Browser.close`) → will-quit รอปิดไฟ → `app.quit()` ครั้งที่สองไม่ทำอะไร โปรแกรมค้างไม่มีหน้าต่าง (log หยุดที่ `app.lights_off_done`)
- ทดสอบ: 352/352 ✅, `tsc` ✅; Preview กล้อง D7100 ขึ้นในหน้าต่างตั้งค่า ✅
- ⏳ ยังไม่ได้ทดสอบ: ส่วนแต่งรูปบนจอ + บันทึกแล้วรอบถัดไปใช้ค่า, ปิดโปรแกรมหลังแก้ (`app.exit`)
- อนุมัติโดย: User

### CHG-051 | 2026-12-11 | ตั้งค่ากล้องจากแท็บทั่วไปของตู้ + บันทึกขั้นตอนปิดโปรแกรม
- คำขอ: "หน้า General ยังตั้งค่ากล้องไม่ได้แบบตัวอย่างมั้ย"
- อ้างอิง: DEC-055
- ไฟล์ที่แก้: `renderer/src/event/CameraBar.tsx` (ใหม่: ย้าย `CameraBar`/`TestShotView` ออกจาก EventApp), `event/EventApp.tsx`, `settings/SettingsApp.tsx` (`LiveCamera`, ช่องสร้างวิดีโอ), `settings.css`, `main/booth.ts` (คำสั่งกล้อง `event:camera*`, ถ่ายทดสอบ, ปรับแสงอัตโนมัติ ใช้ได้ในโหมด kiosk ด้วย; `motion.enabled` บันทึกได้; log `app.windows_closed` / `before_quit` / `will_quit`), `shared/kiosk.ts`, docs/KIOSK-LOOK.md
- ทดสอบ: 352/352 ✅, `tsc` ✅; เปิดโหมด kiosk กับ D7100 จริง: แท็บทั่วไปอ่าน Shutter 1/100 F 4.5 ISO 5000 WB Auto จากกล้องได้ ✅; ปิดโปรแกรมแล้ว log ครบทุกขั้นและไม่มีโปรแกรมค้าง ✅ (ครั้งที่ค้างก่อนหน้าเกิดตอนปิดด้วย CDP `Browser.close` หาสาเหตุไม่เจอ)
- ⏳ ยังไม่ได้ทดสอบ: กดถ่ายทดสอบ/ปรับแสงอัตโนมัติจากหน้าต่างตั้งค่า, เปลี่ยนค่ากล้องจากหน้าต่างตั้งค่า
- อนุมัติโดย: User

### CHG-050 | 2026-12-11 | หน้าตู้ใช้ภาพของร้าน + เมนูคลิกขวา + หน้าต่างตั้งค่า (0.22.0)
- คำขอ: "ออกแบบหน้า UI ให้สอดคล้องกับแแบบเก่า โหมด Kiosk สามารถกดตั้งค่าได้ที่โปรแกรม โดยการกด คลิกขวา สามารถ setting หรือออกจากโปรแกรมได้"
- อ้างอิง: DEC-055, PRD v1.37 UI-6, UI-7, ADM-1
- ไฟล์ที่แก้: `main/kiosk.ts` (ใหม่: `Graphics`, `patchLocalConfig`, `recentPrints`, `serialPorts`), `shared/kiosk.ts` (ใหม่), `main/booth.ts` (`booth://graphic/`, `kioskStaff`: เมนู, หน้าต่างตั้งค่า, IPC `settings:*`), `preload/index.ts`, `renderer/src/screens/Graphic.tsx` (ใหม่: 7 หน้าบนภาพ), `renderer/src/settings/SettingsApp.tsx` + `settings.css` (ใหม่), `renderer/src/App.tsx` (ภาพ + คลิกขวาเมาส์), `main.tsx`, `styles.css` (`gx-*`, `theme-gx`), tests/kiosk.test.ts (+7), `package.json` (0.22.0), docs/KIOSK-LOOK.md (ใหม่), PRD, docs
- ทดสอบ: 352/352 ✅ (exit code), `tsc` ✅; เปิดโปรแกรมจริงโหมด kiosk บนโน้ตบุ๊ก (CDP) กับภาพ Capunli: หน้าแรก → เลือกช่องทาง → จำนวน (−/+ ราคาเปลี่ยน) → QR จริงจาก server (Omise test) → BACK → ยืนยันออก → YES กลับหน้าแรก ✅; คูปองผิดขึ้น "รหัสไม่ถูกต้อง" ✅; หน้าต่างตั้งค่าเปิดในหน้าตู้ทดแทน: ภาพหน้าจอ 7 ช่อง, แผงควบคุมไฟ (สถานะ channel, หาพอร์ต COM), พิมพ์รูปซ้ำส่งงานไปเครื่องพิมพ์จำลอง ✅
- ⏳ ยังไม่ได้ทดสอบ: เมนูคลิกขวาจริง (เมนูของ Windows กดผ่าน CDP ไม่ได้) และหน้าต่างตั้งค่าที่เปิดจากเมนูบนจอ kiosk เต็มจอ, จอสัมผัสกดค้าง, หน้ารับรูป (ต้องถ่ายครบรอบ), ปุ่มบันทึก/เริ่มใหม่ (ไม่ได้เขียน local.json ของเครื่องนี้ — ทดสอบด้วย unit test)
- อนุมัติโดย: User

### CHG-049 | 2026-12-11 | รีเลย์: ไฟถ่ายรูปตามรอบ, เปิดปริ้นเตอร์, รีเซ็ตกล้องทุก N รอบ (0.21.0)
- คำขอ: "ถ้าจ่ายเงินเสร็จไฟเปิด ... หลังถ่ายเสร็จปิดไฟ", "เครื่องปริ้นท์หลังเปิดโปรแกรมติดให้เลย", รีเซ็ตกล้องแบบ "ข"
- อ้างอิง: DEC-054, PRD v1.36 HW-2, CAM-7
- ไฟล์ที่แก้: `main/machine.ts` (`updateLights`, `lightsOff`, `cycleCamera`, รอปริ้นเตอร์ตอนตรวจอุปกรณ์, ช่อง 0 ไม่สั่ง), `main/config.ts` + `config/default.json` (`relay.channels.shootLights` / `printerPower`, `relay.printerBootSec`, `camera.powerCycle.everyRounds`), `main/booth.ts` (ปิดไฟตอนปิดโปรแกรม), tests (+7), `package.json` (0.21.0), docs/POWER-SETUP.md, PRD, docs
- ทดสอบ: 345/345 ✅ (exit code), `tsc` ✅ — กับรีเลย์จำลอง: ไฟเปิดหลังจ่าย/ค้างตอนถ่ายใหม่/ปิดหลังรูปสุดท้าย, ปิดเมื่อ error, ปิดตอนปิดโปรแกรม, รอปริ้นเตอร์ที่เพิ่งเปิด/ไม่ขึ้นจน DeviceError, รีเซ็ตกล้องครบรอบและลูกค้ารอ, ค่าเริ่มต้นไม่รีเซ็ต
- ⏳ ยังไม่ได้ทดสอบ: บอร์ดรีเลย์/ไฟ/ปริ้นเตอร์/กล้องจริง (ยังไม่มีบอร์ด), D7100 ต่อใหม่ได้ไหมหลังตัดไฟขณะเชื่อมอยู่, ปิดไฟตอนปิดโปรแกรมจริง
- อนุมัติโดย: User

### CHG-048 | 2026-12-08 | ลดไฮไลต์อัตโนมัติเมื่อหน้าขาวเกิน (0.20.0)
- คำขอ: "มีระบบป้องกัน over exposue สำหรับคนขาวแล้วเจอแสง ... ลด Highlight ลงมาหน่อย ไม่ได้ใช้กับทุกคนนะ"
- อ้างอิง: DEC-053, PRD v1.35 IMG-7
- ไฟล์ที่แก้: `main/edit/highlights.ts` (ใหม่: `overExposure`, `shoulder`, `softenHighlights`), `main/edit/editor.ts` (`burntOf`, ทำทุกรูปเมื่อเปิด, ตัวอย่างไม่ทำซ้ำสองรอบ), `main/config.ts` + `config/default.json` (`edit.highlights` = true), `main/booth.ts`, tests (+10), `package.json` (0.20.0), docs/EDITING.md, PRD, docs
- ทดสอบ: 338/338 ✅ (exit code), `tsc` ✅; รูปจริงจาก D7100 ในเครื่อง 60 รูป (39 มีหน้า): 59 รูปไม่ถูกแตะ, 1 รูปหน้าสว่างมีเงาวาวที่จมูก/หน้าผาก ได้ระดับ 0.13 (ลดเล็กน้อย) — ดูภาพแล้วตรงกับที่เห็น ✅
- ⏳ ยังไม่ได้ทดสอบ: รูปคนผิวขาวมากใต้แสงแรงจริง (ยังไม่มีรูปแบบนั้นในเครื่อง), ความเร็วตอนพิมพ์บนเครื่องตู้
- อนุมัติโดย: User

### CHG-047 | 2026-12-08 | server รับเงินผ่าน Ksher ได้ (ยังไม่เปิดใช้)
- คำขอ: "ทำระบบสำหรัง ksher ไว้เลย"
- อ้างอิง: DEC-052, PRD v1.34 PAY-8
- ไฟล์ที่แก้: `server/src/ksher.ts` (ใหม่), `server/src/rsa.ts` (ใหม่: MD5 + RSA PKCS#1 v1.5), `server/src/verify.ts` (`judgeKsher`, `estimateFees`), `server/src/index.ts` (เลือกผู้รับเงิน, `/webhooks/ksher`, health, cron), `server/src/admin.ts` + `adminPage.ts` (เลขรายการ/ค่าธรรมเนียมไม่ผูกกับ Omise), `server/src/env.ts`, `server/wrangler.jsonc` (`PAYMENT_PROVIDER` = omise, `KSHER_API_BASE`, `KSHER_MDR_PERCENT`), `server/migrations/0005_ksher.sql`, `server/test/ksher.test.ts` (+18), docs/SERVER-SETUP.md
- ทดสอบ: server 61/61 ✅ (exit code), `tsc` ✅ — กับ Ksher จำลองที่ตรวจลายเซ็นจริง: สร้าง QR, notify ก่อนจ่าย/หลังจ่าย, ยอดไม่ตรง, notify หาย (cron), key ผิด, health; Omise เดิมผ่านทุกข้อ
- ⏳ ยังไม่ได้ทดสอบ: กับ Ksher จริง (ไม่มีบัญชี), รูปแบบ key ที่ Ksher ให้จริง, ยังไม่ deploy (ยังไม่ต้องใช้ — ค่าเริ่มต้นยังเป็น Omise)
- อนุมัติโดย: User

### CHG-046 | 2026-12-08 | กรอบเล็งบนไลฟ์วิว + ไม่ถ่ายทดสอบเอง (0.19.0)
- คำขอ: "เพิ่ม Function ช่องเล็งรูปที่จะใช้เมื่อเอาไปใส่กรอบขณะกำลังถ่ายรูป"; "ยังตั้งค่าไม่เสร็จชอบถ่ายเอง ให้ตั้งเสร็จก่อนค่อยถ่าย ... ปิดไฟช่วยโฟกัสจากระบบหน่อย"
- อ้างอิง: DEC-050, DEC-051, PRD v1.33 MODE-9
- ไฟล์ที่แก้: `renderer/src/liveview.tsx` (ชั้นกรอบเล็ง `drawGuide`, `LiveView guide`), `shared/guide.ts` (`keptPart`), `styles.css`, `screens/Capture.tsx`, `event/EventApp.tsx` (`guideFor`, ปุ่มถ่ายทดสอบสีเหลืองแทนถ่ายเอง), `event/event.css`, `main/machine.ts` + `shared/types.ts` (`slotAspects`), `camera/PhotoboothCamera.cs` (คำสั่ง `prop`), `scripts/build-camera.mjs`, `drivers/camera/builtin.ts`, `main/booth.ts` + `preload` (`event:camera-prop`), tests (+4), `package.json` (0.19.0), PRD, docs
- ทดสอบ: 328/328 ✅ (exit code; motion รันซ้ำผ่าน), `tsc` ✅; D7100 จริงโหมด Event กรอบ 2x6-03: จอแขกมืดสองข้าง เหลือช่องแนวตั้งกลางจอพร้อมเส้นขอบ (ดูจากภาพหน้าจอ) ✅ — ครั้งแรกกรอบไม่ขึ้นเพราะไลฟ์วิวที่พลิกกระจกลอยทับ แก้ด้วย z-index ✅; อ่านค่ากล้องตามรหัส PTP ได้ ✅
- ⏳ ยังไม่ได้ทดสอบ: ปุ่มถ่ายทดสอบสีเหลืองกับคนคุมจริง, กรอบเล็งโหมดตู้กับกล้องจริง, ปิดไฟช่วยโฟกัส (รอหารหัส)
- อนุมัติโดย: User

### CHG-045 | 2026-12-08 | แก้ไลฟ์วิวจอแขกขาวโพลน/บล็อกสี (0.18.1)
- คำขอ: ภาพจอแขกที่ User ส่ง + "เหมือนตัวอย่างภาพจะมีปัญหานะ"
- อ้างอิง: DEC-049, PRD v1.32 MODE-9
- ไฟล์ที่แก้: `main/booth.ts` (`matchIso`, `isoIgnored` จำถาวร, ตั้งค่าครั้งก่อนข้าม ISO ที่กล้องไม่รับ, log `liveview.look` บอกเมื่อใช้ของเดิม), `main/liveLook.ts` (`usableLook`, `LIVE_MEAN_RANGE`), tests (+1), `package.json` (0.18.1), PRD, docs
- ทดสอบ: 324/324 ✅ (exit code), `tsc` ✅; D7100 จริง: ไฟล์ภาพจำลองเสีย (liveMean 16) ถูกทิ้ง ✅; ISO โปรแกรม 100 → เปิดโปรแกรมแล้วตั้งเป็น 5000 ตามรูปเอง, ไลฟ์วิวเฉลี่ย 3 → 80 ✅; ถ่ายทดสอบ → ภาพจำลองใหม่จากเฟรมเฉลี่ย 79.9, จอแขกสีและความสว่างปกติ (ดูจากภาพหน้าจอ) ✅
- ⏳ ยังไม่ได้ทดสอบ: ครบรอบ Event หลายรอบต่อเนื่องหลังแก้, กล้องรุ่นอื่น
- อนุมัติโดย: User

### CHG-044 | 2026-12-08 | จำค่ากล้องครั้งก่อน + ตัวอย่างแต่งรูปซูมที่หน้า (0.18.0)
- คำขอ: "อยากให้มีระบบจำค่า การตั้งค่ากล้องจากครั้งก่อนบันทึกไว้ตอนเริ่มใช้งาน"; "เหมือนตัวอย่างภาพจะมีปัญหานะ"
- อ้างอิง: DEC-048, PRD v1.31 MODE-9
- ไฟล์ที่แก้: ใหม่ `main/cameraMemory.ts`, `main/booth.ts` (`restoreCamera`, จำค่าเมื่อตั้ง, `crop=face`), `main/edit/editor.ts` (`previewFace`, `faceCrop`), `shared/types.ts` (`CameraSettingsInfo.restored`), `event/EventApp.tsx` (ข้อความตั้งค่ากลับ, ตัวอย่าง `crop=face`), ใหม่ `tests/cameraMemory.test.ts` (+5), `package.json` (0.18.0), PRD, docs
- ทดสอบ: 323/323 ✅ (exit code), `tsc` ✅; กล้อง D7100 จริง: ตั้ง F5.6/1/125/WB Daylight จากโปรแกรม → บันทึกลงไฟล์ ✅; ไฟล์ = F8/1/60/WB Auto แล้วเปิดโปรแกรมใหม่ → กล้องกลับเป็น F8.0, 1/60, WB Auto ✅ (ครั้งแรก F ไม่กลับเพราะไฟล์เขียน "8" แต่กล้องใช้ "8.0" — แก้ให้เทียบเป็นตัวเลข); F อ่านค่ากลับช้ากว่าที่ตั้งไม่กี่วินาที; ตัวอย่างแต่งรูปหน้าใส 100% + ลบสิว: เดิมสองรูปเหมือนกัน → ตอนนี้ซูมหน้า เห็นผิวเนียนขึ้น ✅
- ⏳ ยังไม่ได้ทดสอบ: หมุนค่าที่ตัวกล้องแล้วปิด-เปิดโปรแกรม (จำค่าจากตัวกล้อง — มีแค่ unit test), กล้องไม่อยู่โหมด M ตอนเปิด, ตัวติดตั้ง
- อนุมัติโดย: User

### CHG-043 | 2026-12-08 | หลังบ้าน: สถานะและประวัติปัญหารายเครื่อง + ตั้งแจ้งเตือน LINE + หน้าตาแบบระบบเดิม (0.17.0)
- คำขอ: "ทำระบบหลังบ้านที่จะใช้ควบคุมระบบและเช็คข้อผิดพลาดของคนคุม sever สามารถดูและ detect ปัญหาของแต่ละเครื่องได้ และทำปรับ UI ของระบบการดูงานหลังบ้านเป็นแบบนี้ (เว็บหลังบ้านระบบเดิมของ User)"; ถามเพิ่มแล้ว User เลือก: ควบคุม = เปิด/ปิดแจ้งเตือนรายเครื่อง, ข้อผิดพลาด = ปัญหาของเครื่อง
- อ้างอิง: DEC-047, PRD v1.30 ADM-2/ADM-4
- ไฟล์ที่แก้: server — ใหม่ `migrations/0004_monitor.sql` (`booth_status.metrics`, `booth_problems`, `booth_alert_settings`), `src/alerts.ts` (`alertsAllowed`, ประวัติปัญหา, ตัวเลขเครื่อง, ไม่แจ้งนอกเวลา/ปิดชั่วคราว), `src/admin.ts` (`dayRange`, รายงานเลือกวัน/เครื่อง, `boothList`, `problemHistory`, `saveAlertSettings`, POST กันเว็บอื่น), `src/adminPage.ts` (เขียนใหม่ทั้งหน้า), ใหม่ `test/monitor.test.ts` (+8); app — ใหม่ `main/machineStats.ts`, `main/reporter.ts` (`metrics`), `main/booth.ts` (ส่งตัวเลขเครื่อง + ตรวจ `DISK`), tests (+3), `package.json` (0.17.0), PRD, docs
- ทดสอบ: server 43/43 ✅, app 318/318 ✅ (exit code), `tsc` ทั้งสองฝั่ง ✅; เปิด `wrangler dev --local` กับข้อมูลตัวอย่าง (ไม่ใช่ข้อมูลจริง) ดูครบทุกหน้า: สถานะเครื่อง, ประวัติปัญหา, แจ้งเตือน LINE (กดบันทึก → ค่าเปลี่ยน ✅), สรุปรายวันแยกตามเครื่อง ✅
- Deploy: 2026-12-08 ตาม User สั่ง "Deploy เลย" — `d1 migrations apply --remote` (0004 ✅) แล้ว `wrangler deploy` ✅; `/admin` ไม่มีรหัส = 401 ✅
- ⏳ ยังไม่ได้ทดสอบ: ตู้จริงส่งตัวเลขเครื่องเข้า server จริง, LINE จริงตามเวลาเปิด-ปิด, หน้าจอมือถือ (ดูแค่จอแคบในเบราว์เซอร์)
- อนุมัติโดย: User

### CHG-042 | 2026-12-08 | เลือกโหมดตอนเปิดโปรแกรม + แต่งรูปคงที่ทั้งงาน Event (0.16.0)
- คำขอ: "ตอนเปิดโปรแกรมให้เลือกว่าจะใช้โหมดไหน ... โหลด event อยากให้มีการตั้งค่า โดยสามารถเลือกหน้าใส และลบสิวได้ โดย Fix การตั้งค่านั้นในทุกรูปของ event นั้น"
- อ้างอิง: DEC-046, PRD v1.29 MODE-1/MODE-9
- ไฟล์ที่แก้: `main/index.ts` ใหม่ (ถามโหมด แล้วโหลดตัวตู้), `main/booth.ts` (= index.ts เดิม), ใหม่ `main/modeChoice.ts`, `main/config.ts` (`loadConfig` รับโหมดที่เลือก), `electron.vite.config.mts` (ไฟล์ส่วนตู้อยู่ข้าง index.js — ไม่อย่างนั้นหา preload ไม่เจอ), `main/boothShare.ts` (`EventPage.edit`, `setEventEdit`), `main/machine.ts` (`eventEdit`, `eventEditChanged`), `shared/types.ts`, `preload`, `event/EventApp.tsx` + `event.css` (`EditBar`), booth://edit รับ `size` และ `test` (รูปถ่ายทดสอบล่าสุด), tests (+7), `package.json` (0.16.0), PRD, docs
- ทดสอบ: 315/315 ✅ (exit code), `tsc` ✅; แอปจริง: เปิดแล้วขึ้นหน้าเลือกโหมด นับถอยหลัง ✅ → กด Event → โหมด Event เปิด หน้าเลือกปิดเอง ✅ (ครั้งแรกหน้าคนคุมค้าง "กำลังเชื่อมต่อ" เพราะไฟล์ส่วนตู้ถูกแยกไปโฟลเดอร์ย่อย — แก้ใน config แล้วผ่าน); ตั้งหน้าใส 60% + ลบสิว → บันทึกกับงาน, ค่าของรอบถัดไปเปลี่ยน, รูปก่อน/หลังโหลดได้ ✅
- ⏳ ยังไม่ได้ทดสอบ: ถ่ายครบรอบแล้วดูรูปที่พิมพ์/บนเว็บว่าแต่งตามที่ตั้ง (unit test ยืนยันค่าที่ส่งไปแต่งรูปแล้ว), ตัวติดตั้ง (build ใหม่) กับหน้าเลือกโหมด, ปล่อยให้นับถอยหลังจนเปิดเอง
- อนุมัติโดย: User

### CHG-041 | 2026-12-08 | คูปองรหัสฟรี (โหมดตู้) (0.15.0)
- คำขอ: "เปิด mode coupon รหัสฟรี ****" (รหัสจริงไม่เขียนในเอกสาร — repo public)
- อ้างอิง: DEC-045, PRD v1.28 PAY-4
- ไฟล์ที่แก้: `config/default.json` (`coupons: {}`), `main/config.ts` (ตรวจรูปแบบรหัส/qty), `main/machine.ts` (state `EnterCoupon`, `useCoupon`), `shared/types.ts` (`CHOOSE_COUPON`, `SUBMIT_COUPON`, `couponEnabled`, `couponError`), `renderer` (`EnterCoupon` แป้นตัวเลข, ปุ่มคูปอง, strings, styles), tests (+4), `package.json` (0.15.0), PRD, docs; เครื่องนี้: `local.json` ใส่รหัสที่ User ให้ (ไม่อยู่ใน git)
- ทดสอบ: 309/309 ✅ (exit code; รอบแรก `motion.test.ts` ไม่ผ่านครั้งเดียวแบบที่เคยเป็น — ไม่ได้แก้ส่วนนั้น รันซ้ำผ่านทั้งชุด), `tsc` ✅; แอปจริงโหมดตู้: ปุ่มคูปอง → หน้าแป้นตัวเลข → รหัสผิด "รหัสไม่ถูกต้อง" ✅
- ⏳ ยังไม่ได้ทดสอบในแอปจริง: ใส่รหัสถูกจนถ่ายครบรอบ (ทดสอบใน unit test แล้ว)
- อนุมัติโดย: User

### CHG-040 | 2026-12-08 | ภาพจำลองแสงเหมือนรูปทดสอบ + ถ่ายทดสอบเองหลังตั้งค่ากล้อง + สวิตช์ (0.14.1)
- คำขอ: "ระบบจำลองยังไม่ค่อยเหมือน ให้ถ่ายเทสหลังตั้งค่ากล้อง 1 ครั้ง หลังจากนั้นจำลองแสงให้เหมือนกับรูปที่เทสไว้", "ตั้งค่าให้ใช้เป็นภาพจำลองแสง"
- อ้างอิง: DEC-044, PRD v1.27 MODE-9
- ไฟล์ที่แก้: ใหม่ `main/liveLook.ts` (ฮิสโตแกรมต่อสี, เส้นโค้ง, `LookStore`); `main/liveBrightness.ts` (เอา `LiveBrightness`, `exposureOf`, `exposureOfShot`, `colorBalance` ออก), `main/index.ts` (เฟรมก่อนถ่าย → เส้นโค้ง, IPC `event:simulate`; เอา target/tint ออก), `machine.ts` (`setLiveViewLook`), `shared/types.ts` (`LiveLook`, `liveView.look/simulate`), `preload`, `renderer/src/toneMap.ts` (`LookMapper` แทน `ToneMapper`), `liveview.tsx`, `event/EventApp.tsx` + `event.css` (สวิตช์, ถ่ายทดสอบเองหลังตั้งค่า), tests, `package.json` (0.14.1), PRD, docs
- ทดสอบ: 305/305 ✅ (exit code), `tsc` ✅; **D7100 จริง**: เปลี่ยน Shutter 1/100 → 1/80 บนหน้าคนคุม → ถ่ายทดสอบเองหลัง 5 วินาที → ไลฟ์วิวบนจอแขกเทียบรูปจริง: ความสว่าง สี คอนทราสต์ใกล้กันมาก (ดูด้วยตาเทียบสองภาพ) ✅; ปิด/เปิดสวิตช์ ✅
- ⏳ ยังไม่ได้ทดสอบ: ขยับไฟ/คนเข้าออกฉากหลังทำเส้นโค้ง, รอบถ่ายจริงหลายรอบ, ไดรเวอร์ digicam
- อนุมัติโดย: User

### CHG-039 | 2026-12-08 | ตรวจค่าที่ถ่ายจริง (EXIF) + ไลฟ์วิวจำลองรูปจริง + ค่าแนะนำ/ปรับแสงอัตโนมัติ (0.14.0)
- คำขอ: "ต่างเยอะอยู่นะ Live กับ ของจริง หรือว่าทำระบบที่จำลองภาพจริงจากแสง พร้อม setting แนะนำ", "เช็คดีว่าขณะถ่าย setting ที่ตั้งเป็นไปตามจริงมั้ย"
- อ้างอิง: DEC-043, PRD v1.26 MODE-9
- ไฟล์ที่แก้: ใหม่ `main/exif.ts` (อ่าน Shutter/F/ISO/WB จาก JPEG), `main/exposureAdvice.ts` (stop ที่ขาด, ค่าแนะนำ), `renderer/src/toneMap.ts` (ปรับแสง+สีไลฟ์วิวทุกเฟรม); `main/liveBrightness.ts` (`LiveBrightness` เป็นความสว่างเป้าหมาย, `exposureOfShot`, `colorBalance`, `lightReport` วัดหน้า; เอา `gainFor` ออก), `main/index.ts` (ตรวจ EXIF ทุกรูป, IPC `event:auto-exposure` / `event:apply-advice`, ISO ที่กล้องไม่รับ, booth CORS สำหรับอ่านพิกเซลไลฟ์วิว), `machine.ts` (`setLiveViewTarget/Tint`), `shared/types.ts`, `preload`, `liveview.tsx`, `event/EventApp.tsx`, `camera/PhotoboothCamera.cs` (ตั้ง ISO = ปิด Auto ISO, หยุดไลฟ์วิวก่อนตั้ง F, อ่านค่าใหม่เมื่อรายการค่าว่าง, log advanced properties ครั้งเดียว), tests (+10), `package.json` (0.14.0), PRD, docs
- ทดสอบ: 306/306 ✅ (ดูจาก exit code), `tsc` ✅; **D7100 จริง**: EXIF ของรูปเก่ายืนยัน F/ISO ไม่ตรง; ตั้ง F5.6 → รูปเป็น F5.6 ✅; ตั้ง ISO 400/800/1600 → รูปยัง ISO 5000 ❌ (โปรแกรมเตือนและไม่แนะนำ ISO แล้ว); ปรับแสงอัตโนมัติ: 3 รูป 1/30 → 1/100 → 1/50 F3.5 หน้า 144/255 (เป้า 140) ✅; ไลฟ์วิวบนจอ 206–214 เทียบรูป 209–216 ✅
- ⏳ ยังไม่ได้ทดสอบ: ปุ่มบนหน้าคนคุมด้วยมือ (ทดสอบผ่าน IPC), ขยับไฟจริงระหว่างจัดไฟ, ไดรเวอร์ digicam, ตั้ง ISO ที่ตัวกล้องแล้วถ่าย
- อนุมัติโดย: User

### CHG-038 | 2026-12-08 | ไลฟ์วิวตามค่ากล้อง + ปุ่มถ่ายทดสอบแสง (0.13.0)
- คำขอ: "ทำให้ live view เป็นภาพจริงด้วย ถ้าดูที่จอแล้วถ่ายไม่เหมือนกัน จะเป็นเรื่องยากในการจัดไฟ"
- อ้างอิง: DEC-042, PRD v1.25 MODE-9
- ไฟล์ที่แก้: `main/liveBrightness.ts` (`exposureOf`, `LiveBrightness`, `lightReport`, `previewUrl`; เอา `blend/loadGain/saveGain` ออก, ตัวคูณต่ำสุด 0.1), `main/index.ts` (IPC `event:test-shot`, `event:live-mean` สำหรับตรวจ; จำค่ากล้องล่าสุดที่อ่านได้ เพราะหลังถ่าย Nikon ไม่บอก Shutter ชั่วครู่), `shared/types.ts` (`TestShot`), `preload`, `event/EventApp.tsx` + `event.css` (ปุ่มและผลถ่ายทดสอบ), tests (+3 แทน 1), `package.json` (0.13.0), PRD, docs
- ทดสอบ: 296/296 ✅ (รอบหนึ่งก่อน commit `motion.test.ts` "keeps only the last seconds" ไม่ผ่าน 1 ครั้ง — ไม่ได้แก้ส่วนนั้น, รันเดี่ยว 3 รอบและทั้งชุดซ้ำผ่าน *(อนุมาน: จังหวะเวลา ffmpeg ตอนเครื่องทำงานหนัก)*; commit หลุดไปก่อนเพราะสคริปต์ตรวจผลผิด), `tsc` ✅; **D7100 จริง**: วัดว่าไลฟ์วิวไม่ตามค่ากล้อง (1/80 กับ 1/4000 สว่างเท่ากัน); ถ่ายทดสอบ → ไลฟ์วิวบนจอเท่ารูปจริง (134 vs 133, 126 vs 126 จาก 255); เปลี่ยน 1/1000 → 1/320 แล้วถ่ายทดสอบ: ไลฟ์วิว 46 vs รูป 48 ✅; ปุ่มและผลบนหน้าคนคุมแสดงถูก ✅
- ⏳ ยังไม่ได้ทดสอบ: ขยับไฟจริงแล้วถ่ายทดสอบ, ไดรเวอร์ digicam
- อนุมัติโดย: User

### CHG-037 | 2026-12-08 | แก้ปรับ Shutter / F ไม่ได้ทั้งที่กล้องอยู่โหมด M (0.12.1)
- คำขอ: "ปรับ F กับ speed shutter ยังไม่ได้"
- อ้างอิง: DEC-039
- สาเหตุ: กล้องอยู่โหมด M จริง แต่ไลบรารีกล้องบอกว่า F ตั้งไม่ได้ และอ่านค่า Shutter ไม่ได้ *(อนุมาน: เพราะเปิดไลฟ์วิวค้างไว้ตั้งแต่ต่อกล้อง)*
- ไฟล์ที่แก้: `camera/PhotoboothCamera.cs` (ถ้าโหมดกล้องเป็น M/S/A แต่ค่าดูผิด ให้เรียกขั้น "อ่านค่าใหม่" ของไลบรารีเอง ทุก ≥10 วินาที; รายงานโหมดกล้องและค่าที่ตั้งไม่ได้ด้วย `enabled: false`), `cameraProgram.ts`, `drivers/camera/*` (`settings()` คืน `{values, mode}`), `studio/builtinTether.ts` (ไม่แสดงค่าที่ตั้งไม่ได้), `shared/types.ts` (`CameraSettingsInfo`), `event/EventApp.tsx` (แสดงค่าปัจจุบันแม้ตั้งไม่ได้ + บอกโหมดกล้อง), test, `package.json` (0.12.1), docs
- ทดสอบ: 293/293 ✅, `tsc` ✅; **D7100 จริง (โหมด M)**: Shutter ขึ้น 58 ค่า F ขึ้น 20 ค่า; ตั้ง 1/125 และ F4.0 → อ่านกลับจากกล้องได้ค่านั้น → ตั้งกลับ 1/640 F2.5 ✅
- ⏳ ยังไม่ได้ทดสอบ: โหมด S / A / P, กล้องยี่ห้ออื่น
- อนุมัติโดย: User

### CHG-036 | 2026-12-08 | โฟกัสที่หน้าก่อนถ่าย (0.12.0)
- คำขอ: "เหมือนมันไม่โฟกัสก่อนมันถ่ายเลยทันทีเป้นไปได้มั้ย"
- อ้างอิง: DEC-041
- ไฟล์ที่แก้: `camera/PhotoboothCamera.cs` (คำสั่ง `focus` {x,y}: ย้ายจุดโฟกัสในไลฟ์วิว + `AutoFocus()`; ถ่ายด้วย `CapturePhotoNoAf()` ถ้าเพิ่งโฟกัส), `drivers/camera/index.ts|builtin.ts` (`prepare()`, `focus()`), `machine.ts` (สั่งโฟกัส 2 วินาทีก่อนถ่าย), `main/index.ts` (หาหน้าในไลฟ์วิว), `liveBrightness.ts` (`faceToFocus`), tests (+3), `package.json` (0.12.0), docs
- ทดสอบ: 293/293 ✅, `tsc` ✅; build `PhotoboothCamera.exe` ใหม่ ✅; **D7100 จริง**: รูปที่ 1 เจอหน้า → โฟกัสที่หน้า, รูปที่ 2 ไม่เจอหน้า → โฟกัสจุดเดิมของกล้อง; ทั้งสองรูปหน้าคม ฉากหลังเบลอ (ก่อนแก้: โฟกัสผนัง) ✅; การหาหน้า+สั่งโฟกัสใช้ ~0.26 วินาที
- ⏳ ยังไม่ได้ทดสอบ: หลายคนในภาพ (เลือกหน้าใหญ่สุด), ที่มืดมาก, คนขยับหลังโฟกัสในช่วง 2 วินาทีสุดท้าย; ตัวติดตั้งยังมี `PhotoboothCamera.exe` ตัวเก่า (ต้อง build ตัวติดตั้งใหม่)
- อนุมัติโดย: User

### CHG-035 | 2026-12-08 | ปรับค่ากล้องจากโปรแกรม + ไลฟ์วิวสว่างเท่ารูปจริง (0.11.0)
- คำขอ: "สามารถปรับ F speed shutter white balance ได้มั้ย ทำให้ปรับได้ที่ Soft ware เรา" + "ทำไมภาพ Live view มันมืด ปรับให้เหมทอนหลังถ่ายตั้งแต่ live view ได้มั้ย"
- อ้างอิง: DEC-039, DEC-040, PRD v1.24 MODE-9
- ไฟล์ที่แก้: `shared/types.ts` (`CameraSettings`, `liveView.brightness`), `drivers/camera/index.ts|digicam.ts|builtin.ts` (`settings()`, `setSetting()`, `keepChoice`), `main/liveBrightness.ts` (ใหม่), `main/index.ts` (IPC `event:camera`, `event:camera-set`; ห่อกล้องวัดความสว่างตอนถ่าย), `machine.ts` (`setLiveViewBrightness`), `preload`, `event/EventApp.tsx` + `event.css` (แถบค่ากล้อง), `renderer/liveview.tsx` (`brightness()`), `tests/cameraSettings.test.ts` (ใหม่ 5 ข้อ), `package.json` (0.11.0), PRD, docs
- ทดสอบ: 290/290 ✅, `tsc` ✅; **D7100 + ตัวคุมกล้องของเรา**: อ่าน ISO (100…Hi 2) และ WB (Auto, Daylight, …) ได้, ตั้ง ISO 200 แล้วกล้องเปลี่ยนจริง แล้วตั้งกลับ 100 ✅; Shutter/F ไม่ขึ้นเพราะกล้องไม่ได้อยู่โหมด M (แสดงข้อความบอก) ✅; ไลฟ์วิว: วัดได้ตัวคูณ ~3.8 ภาพหน้าจอหลังปรับสว่างใกล้รูปจริง, ค่าจำไว้หลังเปิดโปรแกรมใหม่ ✅
- ⏳ ยังไม่ได้ทดสอบ: ตั้ง Shutter/F จริง (ต้องหมุนกล้องเป็น M), ไดรเวอร์ digicam กับแถบค่ากล้องบนกล้องจริง (ทดสอบแค่กับ builtin), จอแขกบนจอที่สอง
- อนุมัติโดย: User

### CHG-034 | 2026-12-08 | ทดสอบตัวคุมกล้องของเรา (builtin) กับ Nikon D7100 จริง
- คำขอ: "เราทำโปรแกรมคุมกล้องของเราเองเลยไม่ได้หรอ" → "ลองเลย"
- อ้างอิง: DEC-027, DEC-036
- ไฟล์ที่แก้: docs เท่านั้น (`CAMERA-BUILTIN.md`, `HANDOFF.md`); เครื่องนี้ `local.json` เปลี่ยนเป็น `camera.driver: "builtin"` (สำรองค่าเดิมที่ `%APPDATA%\photobooth-backup\local.event-digicam.json`)
- ทดสอบ: ไม่เปิด digiCamControl; `PhotoboothCamera.exe` เห็น D7100 ใน ~2 วินาที, ภาพสดขยับ (ภาพหน้าจอ 3 ภาพต่างกัน), ถ่ายครบรอบกรอบ 2x6-03 2 รูป รูปละ ~2 วินาที → ประกอบ → พิมพ์ (จำลอง) → ขึ้นเว็บ (3 รูป) ✅, กลับหน้าว่างแล้วภาพสดกลับมา ✅
- ⏳ ยังไม่ได้ทดสอบ: รายการที่เหลือใน CAMERA-BUILTIN.md (ดึงสาย, กล้องหลับ, ถ่าย 200 รูป), โหมดนี้รูปส่งตรงเข้าคอม ไม่เก็บใน SD card; ค่า shutter/F ที่รายงานเป็น "?" (ยังไม่ได้ดูสาเหตุ)
- อนุมัติโดย: User

### CHG-033 | 2026-12-08 | กล้อง Nikon ถ่ายได้ขณะเปิด live view ตลอดในโหมด Event (0.10.2)
- คำขอ: "ต่อกล้องแล้ว" → "ทำไมใช้งานไม่ได้" → "เทสสิ" → "live view ไม่ realtime"
- อ้างอิง: DEC-038, MODE-9, CAM-4
- ไฟล์ที่แก้: `drivers/camera/digicam.ts` (`showLiveView()`; ถ้าสั่งถ่ายแล้วได้ "Invalid status" ให้ตั้งโฟลเดอร์และชื่อไฟล์ของ digiCamControl แล้วถ่ายผ่าน `?CMD=LiveView_Capture`), `index.ts` (ภาพ live view จาก digiCamControl ขอใหม่ทุกครั้ง ไม่ใช้ของที่ Chromium เก็บไว้ — เดิม URL เดียวกันทุกเฟรม ภาพจึงค้าง; โหมด event เปิด live view ค้างไว้ ตอนว่าง/ก่อนถ่าย/หลังถ่าย ทุก 20 วินาทีตอนว่าง), `tests/digicam.test.ts` (+1), `package.json` (0.10.2), docs
- ทดสอบ: digicam 10/10 ✅, `tsc` ✅; **กล้องจริง Nikon D7100 + digiCamControl 2.1.7**: ถ่ายครบรอบกรอบ 2x6-03 (2 รูป) รูปละ ~2 วินาที → ประกอบรูป → พิมพ์ (ปริ้นเตอร์จำลอง) → ขึ้นเว็บของงาน (`share.session_online`, 3 รูป) ✅; live view: digiCamControl ให้ภาพใหม่ ~15 เฟรม/วินาที, ภาพหน้าจอคนคุม 3 ภาพห่างกันไม่ถึงวินาทีต่างกันทั้งหมด ✅ (User ยืนยันว่าภาพลื่นแล้ว: "Smooth now"); ทดสอบทั้งหมด 285/285 ✅ (รอบแรกไม่ผ่าน 1 ข้อ รันซ้ำผ่าน — เหมือน CHG-032)
- ที่พบระหว่างทาง: ไม่มีการ์ดในกล้อง กล้องไม่ยอมลั่นชัตเตอร์ (ใส่การ์ดแล้วหาย); ถ่ายตอน live view เปิดด้วยคำสั่งปกติได้ "Invalid status" ทุกครั้ง; ครั้งหนึ่ง digiCamControl ค้างหลังถูกสั่งเริ่มใหม่ (ตอบ "OK" แต่ไม่ทำอะไร) ปิดแล้วเปิดใหม่หาย — ยังไม่รู้สาเหตุ *(อนุมาน: เกิดจากการทดลองสั่งหลายแบบก่อนหน้า)*
- ⏳ ยังไม่ได้ทดสอบ: ปริ้นเตอร์จริง, จอแขกบนจอที่สอง, การปรับแสง (รูปทดสอบมืด — ค่าที่กล้องตอนนั้น 1/640 F2.5 ISO 5000)
- อนุมัติโดย: User

### CHG-032 | 2026-12-06 | โหมด Event ให้แค่รูป (0.10.1)
- คำขอ: "ใน mode Event เอาแค่รูป"
- อ้างอิง: DEC-037, MODE-9
- ไฟล์ที่แก้: `index.ts` (ทำวิดีโอและรับคลิปเฉพาะโหมดตู้), `event/EventApp.tsx` (ไม่อัดคลิป), `package.json` (0.10.1), docs
- ทดสอบ: 284/284 ✅ (รอบแรกมี 1 ข้อไม่ผ่าน ไม่ได้บันทึกว่าข้อไหน รันซ้ำผ่านครบ ยังไม่ได้ยืนยันว่าเป็นเรื่องจังหวะเวลา), `tsc` ✅
- ⏳ ยังไม่ได้ทดสอบ: เปิดโปรแกรมโหมด event จริงหลังแก้ (แก้แค่เงื่อนไข)
- อนุมัติโดย: User

### CHG-031 | 2026-12-06 | งาน Event แบบใหม่: notebook คุม จอแขก พิมพ์ทันที QR เดียว (0.10.0)
- คำขอ: "เปลี่ยนใหม่ Flow ตามนี้ …" + "หน้าเริ่มคือ ให้เลือกกรอบ ก่อน"
- อ้างอิง: DEC-036, MODE-3, MODE-9
- ไฟล์ที่สร้างใหม่: `app/src/renderer/src/event/EventApp.tsx` (หน้าคนคุม + จอแขก), `event/event.css`
- ไฟล์ที่แก้: `machine.ts` (`START_WITH_TEMPLATE`, `CANCEL_SESSION`, ไม่มีหมดเวลาในหน้าที่รอคนคุม, ถ่ายใหม่ไม่จำกัด, ข้ามขั้นแต่งรูป), `shared/types.ts`, `config.ts` + `default.json` (`event.doneSec`), `boothShare.ts` (หน้าเดียวของงาน, เอาออกจากเว็บ, งานใหม่), `index.ts` (จอแขกบนจอที่สอง, `event:*`), `preload`, `main.tsx`, `Capture.tsx` (`useCountdownClip`), `studio/sign.ts` (ข้อความป้าย), `gallery/src/index.ts` (รายการใหญ่ขึ้น 2 MB), `gallery/public/index.html` (`#all`), tests, `package.json` (0.10.0), docs
- ทดสอบ: ตู้ 284/284 ✅ (+5 ใหม่, แก้ 3 ข้อเดิมที่อาศัยหมดเวลา), เว็บรับรูป 8/8 ✅, `tsc` ✅; โปรแกรมจริงโหมด event + เว็บแคมโน้ตบุ๊ก + ปริ้นเตอร์จำลอง + เว็บรับรูปจำลอง: เลือกกรอบ → ถ่าย → ถ่ายใหม่ → ใช้รูป 4 รูป → พิมพ์ → รอบ 2 (กรอบ 2x6) เริ่มระหว่างโชว์รูป ✅; หน้าจอแขก (ลองในหน้าต่างเดียวกัน) นับถอยหลังและโชว์รูปที่พิมพ์ ✅; ป้าย QR ✅; หน้า `#all` สองรอบเรียงใหม่สุดก่อน มีรูปพิมพ์ วิดีโอ รูปเดี่ยว ✅; เอาออกจากเว็บแล้วหายจากหน้า ✅
- ⏳ ยังไม่ได้ทดสอบ: จอที่สองจริง (HDMI), กล้อง D7200 ผ่าน digiCamControl, ปริ้นเตอร์จริง, deploy เว็บรับรูปเวอร์ชันนี้, งานที่มีหลายร้อยรอบบนมือถือ
- อนุมัติโดย: User

### CHG-030 | 2026-12-05 | วิดีโอในกรอบ + ภาพเคลื่อนไหวสั้น ของตู้ (0.9.0)
- คำขอ: "ทำ GIF กับ vdo แบบนี้ https://photoboothqr.com/d1/XBSk3Vm" → เคลื่อนไหวจริงเหมือนตัวอย่าง, เฉพาะตู้ก่อน
- อ้างอิง: DEC-035, IMG-4, IMG-5, SHR-1
- ไฟล์ที่สร้างใหม่: `app/src/main/motion.ts` (ffmpeg: ตัดคลิป ใส่สี ประกอบกรอบทีละภาพ เข้ารหัส MP4), `app/tests/motion.test.ts`
- ไฟล์ที่แก้: `liveview.tsx` (`startClip`), `Capture.tsx` (อัดระหว่างนับถอยหลัง), `preload/index.ts` (`saveClip`), `index.ts` (`booth:clip`, หา ffmpeg, `motionOf`), `machine.ts` (`sessionDir`, ส่ง id กรอบ), `boothShare.ts` (ทำ + อัปโหลดวิดีโอ, `videos` ในรายการ, เว็บไม่รับ = ข้าม), `compose.ts` (เก็บรูปของกรอบไว้ใช้ซ้ำ), `editor.ts` (`look`), `config.ts` + `default.json` (`motion`), `gallery/src/index.ts` (.mp4 + Range), `gallery/public/index.html` (ภาพเคลื่อนไหว), tests, `package.json` (0.9.0), docs
- ทดสอบ: ตู้ 279/279 ✅ (+7, ใช้ ffmpeg จริง), เว็บรับรูป 8/8 ✅ (+2), `tsc` ✅ ทั้งสอง; โปรแกรมจริงกับกล้องโน้ตบุ๊ก (เว็บแคม) ครบรอบ 4 ช็อต กรอบ 4x6-401 ฟิลเตอร์ film + เว็บรับรูปจำลองในเครื่อง: คลิป 4 ไฟล์, ทำวิดีโอ 2 ไฟล์ใน 7.3 วินาที, หน้า `#booth` เล่นวิดีโอ 1080×1620 และ 720×1080 เองได้ ✅ (ห้องมืด ภาพจึงมืดเท่ารูปนิ่ง)
- Deploy เว็บรับรูปแล้ว: เว็บจริงรับเส้นทาง .mp4 (ไม่มีรหัส = 401) และหน้าเว็บมีหัวข้อภาพเคลื่อนไหว ✅
- ⏳ ยังไม่ได้ทดสอบ: อัปวิดีโอขึ้นเว็บจริงจากตู้, เปิดบน iPhone/Android จริง + ปุ่มบันทึกวิดีโอ, กล้อง DSLR (ไลฟ์วิว digiCamControl/builtin), เครื่องตู้จริง (ความเร็ว), ตัวติดตั้งยังไม่มี ffmpeg (เครื่องที่ไม่มี ffmpeg = ไม่มีวิดีโอ รูปยังขึ้นครบ)
- อนุมัติโดย: User

### CHG-029 | 2026-12-05 | QR รับรูปเฉพาะรอบของตู้ + รายงานยอดขายรายเดือน (0.8.0)
- คำขอ: "แล้ว QR code ตอนจบหละ ระบบ ดูย้อน … รวมย้อนหลังหักค่าธรรมเนียม ทำบัญชีประจำเดือนได้"
- อ้างอิง: DEC-034, SHR-2, ADM-2
- ไฟล์ที่สร้างใหม่: `app/src/main/boothShare.ts`, `app/tests/boothShare.test.ts`, `server/src/admin.ts`, `server/src/adminPage.ts`, `server/migrations/0003_fees.sql`, `server/test/admin.test.ts`
- ไฟล์ที่แก้: `machine.ts`, `index.ts`, `config.ts` + `default.json` (`share`), `shared/types.ts` (`shareLink`), `Status.tsx` (QR จริง), `strings.ts`, `styles.css`, `gallery/public/index.html` (โหมด `#booth`), `server/src/index.ts` (เก็บค่าธรรมเนียม, cron `fillFees`, `/admin`), `omise.ts`, `verify.ts`, `env.ts`, `server/vitest.config.mts`, `package.json` (0.8.0), docs
- ทดสอบ: ตู้ 272/272 ✅ (+5), server 35/35 ✅ (+4), `tsc` ✅ ทั้งสอง; โปรแกรมที่แพ็กแล้ว + เว็บรับรูปจำลอง: จบรอบแล้วขึ้น QR จริง รูปพิมพ์ขึ้นเว็บ ✅; หน้า `#booth` บนมือถือจำลอง: ไม่ถามเลขคิว แสดงรูป ปุ่มบันทึก ✅; หน้ารายงานกับข้อมูลจำลอง: ยอดรวม ค่าธรรมเนียม สุทธิ รายวัน แจ้งเตือนรายการต้องคืนเงิน ✅
- ⏳ ยังไม่ได้ทดสอบ: deploy จริง (เว็บรับรูป + server + migration 0002/0003 + ADMIN_PASSWORD), สแกน QR ด้วยมือถือจริง, ค่าธรรมเนียมจาก Omise จริง (ทดสอบกับ Omise จำลอง), เปิด CSV ใน Excel จริง
- อนุมัติโดย: User

### CHG-028 | 2026-12-05 | เชื่อม Omise (test mode) กับระบบจ่ายเงินจริง
- คำขอ: "ทำระบบ QR code scan" → "แสกนจ่ายค่าบริการ" → "สมัคร Omise" → "สมัครแล้วทำให้เลย"
- อ้างอิง: DEC-018, DEC-019, PAY-2
- ไม่ได้แก้โค้ด: User สมัคร Omise และวาง secret key / webhook secret เอง (`wrangler secret put`); เครื่องพัฒนาเปลี่ยน `local.json` เป็นโหมดตู้, `payment.provider: "server"`, ปริ้นเตอร์จำลอง (ค่า Event สำรองไว้ที่ `%APPDATA%\photobooth-backup\local.studio.json`)
- ทดสอบ: health `ok` ✅; QR หมดอายุ → กลับหน้าแรก ✅; Mark as paid → webhook `charge.complete` ลายเซ็นผ่าน → ตู้ไปหน้าเลือกกรอบใน ~2 วินาที ✅ (กล้องในโน้ตบุ๊ก)
- ⏳ ยังไม่ได้ทดสอบ: บัญชี live, สแกนจ่ายด้วยแอปธนาคารจริง, ปริ้นเตอร์จริง
- อนุมัติโดย: User

### CHG-027 | 2026-12-05 | ลบสิวแบบใหม่ ลดรอยแดง ปุ่ม "ลบไฝด้วย" (0.7.0)
- คำขอ: "ปรับเลย" (ลบสิวเม็ดใหญ่ ไม่เหลือวง ลดรอยแดง เพิ่มตัวเลือกลบไฝ ปิดไว้ก่อน)
- อ้างอิง: DEC-033, IMG-7
- ไฟล์ที่แก้: `retouch.ts` (เติมสีจากขอบ + ยืมผิวข้างๆ, ลดรอยแดง, ไฝ, เขตตา/ปาก, ทำงานที่ 480 px), `shared/edit.ts` (`moles`), `editor.ts`, `share.ts`, `machine.ts`, `index.ts`, `FramePicker.tsx`, `Filter.tsx`, `Smooth.tsx` + `StudioApp.tsx` (เลื่อนแถบแล้วกดปุ่มเร็วๆ ค่าไม่ทับกัน), `strings.ts`, `package.json` (0.7.0), tests, docs
- ทดสอบ: 267/267 ✅ (+3), `tsc` ✅; เทียบก่อน/หลังกับรูปหน้าจริงของ User 3 รูป และรูปตัวอย่างอีก 5 หน้า: สิวที่คางและใต้ปากหาย ไม่เหลือวง ตา ปาก เครา ไม่เสีย ✅; โปรแกรมที่แพ็กแล้ว: ตู้กด "ลบไฝด้วย" ได้และพิมพ์ได้, Event รวมงาน 4 รูป ~2 วินาที ✅
- ⏳ ยังไม่ได้ทดสอบ: รูปจากกล้องจริง (D7200), iPad จริง, ผิวคล้ำมาก; รอยแดงข้างจมูกในเงาอาจยังเหลือ
- อนุมัติโดย: User

### CHG-026 | 2026-12-05 | รูปเดี่ยวบนเว็บแต่งแล้ว + หน้าเนียนเป็นเปอร์เซ็นต์ (0.6.0)
- คำขอ: "ทำอย่างอื่นก่อน" → "รูปเดี่ยวแต่งแล้วบนเว็บ"; "สามารถปรับแต่งเรื่องหน้าเนียนได้มั้ยว่าเอากี่ เปอร์เซ็น"
- อ้างอิง: DEC-032, IMG-7, SHR-1
- ไฟล์ที่สร้างใหม่: `app/src/renderer/src/Smooth.tsx` (แถบเลื่อน ใช้ทั้ง iPad คอม และตู้)
- ไฟล์ที่แก้: `share.ts`, `editor.ts` (`photo`), `retouch.ts`, `shared/edit.ts`, `studio.ts` (แปลงค่าของงานเก่า), `config.ts` (`edit.smooth` 0 หรือ 5–100), `index.ts`, `FramePicker.tsx`, `StudioApp.tsx`, `Filter.tsx`, `strings.ts`, css, `package.json` (0.6.0), tests, docs
- ทดสอบ: 264/264 ✅ (+2), `tsc` ✅; โปรแกรมที่แพ็กแล้วกับกล้องจำลองและเว็บรับรูปจำลองในเครื่อง: รูปเดี่ยวที่อัปโหลดสีเดียวกับในกรอบ ✅; แถบเลื่อนในหน้าตั้งค่า หน้าเลือกกรอบ และหน้าแต่งรูปของตู้ ✅
- ⏳ ยังไม่ได้ทดสอบ: ลากแถบด้วยนิ้วบน iPad จริง, อัปโหลดขึ้นเว็บจริงรอบนี้ (ฝั่งเว็บไม่ได้แก้), สิวจริงจากกล้องจริง
- อนุมัติโดย: User

### CHG-025 | 2026-12-05 | หน้า "งาน": สร้าง สลับ เปลี่ยนชื่องาน (0.5.0)
- คำขอ: "มีอะไรทำได้อีก" → "หน้าสร้างงานใหม่"
- อ้างอิง: DEC-031, MODE-8
- ไฟล์ที่สร้างใหม่: `app/src/main/studio/events.ts`, `app/src/renderer/src/studio/Events.tsx`, `app/tests/events.test.ts`
- ไฟล์ที่แก้: `index.ts`, `config.ts` (`inputDir` ว่างได้ ยกเว้นใช้โปรแกรมกล้องอื่น), `studio.ts`, `share.ts`, `remote.ts`, `preload`, `shared/studio.ts`, `StudioApp.tsx`, `studio.css`, `FrameApp.tsx` (iPad ไม่แสดงรูปค้างของงานก่อน), `package.json` (0.5.0), tests, docs
- ทดสอบ: 262/262 ✅ (+9), `tsc` ✅; โปรแกรมที่แพ็กแล้ว (กล้องจำลอง): สร้างงานขณะมีงานพิมพ์ค้าง → ถามยืนยัน → เปิดใหม่เองเป็นงานใหม่ กรอบและ PIN เดิม คิวเริ่มใหม่ → ถ่าย → เปลี่ยนชื่อ → กลับงานเก่า รูปและงานค้างอยู่ครบ ✅
- ⏳ ยังไม่ได้ทดสอบ: iPad จริงระหว่างเปลี่ยนงาน, กล้องจริง, เปลี่ยนชื่อแล้วดูบนเว็บรับรูปจริง
- อนุมัติโดย: User

### CHG-024 | 2026-12-05 | ฟิลเตอร์ หน้าเนียน ลบสิว (อยู่ใน 0.4.0)
- คำขอ: "อยากพัฒนาให้สามารถ add fliter มีการใส่ function ลบสิว หรือทำให้หน้าเนีนยด้วย"
- อ้างอิง: DEC-030, IMG-1, IMG-2, IMG-7, BR-02
- ไฟล์ที่สร้างใหม่: `app/src/main/edit/*`, `app/src/shared/edit.ts`, `app/face/PhotoboothFace.cs`, `app/scripts/build-face.mjs`, `app/src/renderer/src/screens/Filter.tsx`, `app/tests/edit.test.ts`, `docs/EDITING.md`
- ไฟล์ที่แก้: `compose.ts`, `studio.ts`, `remote.ts`, `machine.ts` (state `SelectFilter`; ตู้เปลี่ยนจาก `composeToFile` เป็น `composeLargePhotos`), `index.ts`, `config.ts` + `default.json` (`edit`, `timeoutsSec.selectFilter`), `shared/*`, `FramePicker.tsx`, `StudioApp.tsx`, `App.tsx`, `strings.ts`, css, `package.json`, tests
- ทดสอบ: 253/253 ✅ (+13), `tsc` ✅; โปรแกรมที่แพ็กแล้ว ทั้ง Event และตู้ (กล้องจำลอง จ่ายเงินจำลอง พิมพ์ลงไฟล์) เลือกฟิลเตอร์แล้วพิมพ์ครบวงจร ✅; ดูด้วยตากับรูปคน 8 คนหลายสีผิว สิวที่ใช้ทดสอบเป็นจุดที่วาดเพิ่ม; รูปขนาด 15 MP ใช้เวลาแต่งราว 1.2 วินาที; ประกอบ 1 งานพร้อมแต่ง ~1 วินาที
- ⏳ ยังไม่ได้ทดสอบ: สิวจริงจากกล้องจริง, ไฟจริงของงาน, คนกลุ่มใหญ่, iPad จริง, สีบนกระดาษ DNP
- อนุมัติโดย: User

### CHG-023 | 2026-12-05 | ระบบคุมไฟ เปิด ปิด รีเซ็ต
- คำขอ: "ทำเพิ่มเรื่องระบบคุมไฟ ในอนาคตโดยใช้สวิต โดยสามารถสั่งให้ไฟเปิด หรือ ปิด รีเซ็ตได้"
- อ้างอิง: DEC-029, HW-1, HW-2, HW-4, CAM-7
- ไฟล์ที่สร้างใหม่: `app/src/main/drivers/relay/switches.ts`, `app/tests/switches.test.ts`, `docs/POWER-SETUP.md`
- ไฟล์ที่แก้: `relay/index.ts`, `config.ts` + `default.json` (`relay.serial`, `resetOffMs`, `switches`), `index.ts`, `machine.ts` (ไฟไม่ขวางการทำงาน), `preload`, `shared/studio.ts`, `StudioApp.tsx`, `studio.css`
- ทดสอบ: 240/240 ✅ (+8 ใช้สวิตช์จำลองผ่าน HTTP จริงบนเครื่อง), `tsc` ✅
- ⏳ ยังไม่ได้ทดสอบ: สวิตช์จริงทุกยี่ห้อ, บอร์ดรีเลย์จริง (เครื่องพัฒนาไม่มีพอร์ต COM; ทดสอบได้แค่กรณีไม่พบพอร์ต)
- อนุมัติโดย: User

### CHG-022 | 2026-12-05 | พิมพ์ออกเครื่องปริ้นท์จริงผ่าน Windows (0.4.0)
- คำขอ: "มีอะไรที่ทำอีกตอนยังไม่มีกล้องกับเครื่องปริ้นท์มั้ย" → "ระบบสั่งพิมพ์"
- อ้างอิง: DEC-028, PRN-1, PRN-3, PRN-4, PRN-5, PRN-9, BR-01
- ไฟล์ที่สร้างใหม่: `app/print/PhotoboothPrint.cs`, `app/scripts/build-print.mjs`, `app/src/main/drivers/printer/windows.ts`, `app/tests/windowsPrinter.test.ts`, `docs/PRINTER-SETUP.md`
- ไฟล์ที่แก้: `printer/index.ts` (`PrintOptions`), `studio.ts` (ตรวจปริ้นเตอร์ทุก 15 วินาที, ยกเลิกงานที่ค้าง), `machine.ts`, `index.ts`, `config.ts` + `default.json` (`printer.driver: auto`, `timeoutsSec.print` 180), `preload`, `shared/studio.ts`, `StudioApp.tsx` (หน้าเลือกปริ้นเตอร์), `package.json` (`build:print`, 0.4.0), tests
- ทดสอบ: 232/232 ✅ (+6), `tsc` ✅; Print to PDF จริง: ขนาดจริง 4×6 กลางกระดาษ Letter, กระดาษ 6.15×4.13 เต็มแผ่น, 2×6 สองแถบแบ่งกลาง, 2 ใบ = 2 หน้า, งานที่ถูกพักแจ้งบนจอและยกเลิกออกจากคิว Windows ได้; โปรแกรมที่แพ็กแล้วครบวงจรในโหมด Event ✅
- เปิดบริการ Print Spooler ของเครื่องพัฒนา (เดิมปิดอยู่) โดย User อนุญาต
- ⏳ ยังไม่ได้ทดสอบ: DNP DS-RX1 หรือเครื่องจริงใดๆ (ตัดครึ่ง, สี, ขอบ, ข้อความกระดาษหมด), โหมดตู้กับเครื่องจริง
- อนุมัติโดย: User

### CHG-021 | 2026-12-05 | ตัวคุมกล้องในโปรแกรมเราเอง ไม่ต้องใช้ digiCamControl (0.3.0)
- คำขอ: "เราสามารถจะเอาการทำงานของ digicamcontrol รุ่นนี้มาเป็นของเราเลยได้มั้ย โดยที่ไม่ต้องติดตั้งหรือ ใช้ร่วม" → "ทำเลย"
- อ้างอิง: DEC-027, CAM-1, CAM-7, CAM-9
- ไฟล์ที่สร้างใหม่: `app/camera/PhotoboothCamera.cs`, `app/scripts/build-camera.mjs`, `app/src/main/drivers/camera/cameraProgram.ts` + `builtin.ts`, `app/src/main/studio/builtinTether.ts`, `app/tests/cameraProgram.test.ts`, `docs/CAMERA-BUILTIN.md`
- ไฟล์ที่แก้: `index.ts`, `config.ts` + `default.json` (`camera.driver: "builtin"`, `studio.camera`), `shared/studio.ts` + `StudioApp.tsx` (สถานะ "มีโปรแกรมกล้องอื่นเปิดอยู่"), `package.json` (`build:camera`, resources/camera, 0.3.0), `THIRD-PARTY.txt`, `tests/digicam.test.ts`, `tests/studio.test.ts`
- ทดสอบ:
  - 226/226 ✅ (+18), `tsc` ✅ — 18 ข้อใหม่ใช้ `PhotoboothCamera.exe` และไลบรารีกล้องตัวจริง จำลองเฉพาะตัวกล้อง: รูปขาดกลางทาง, โอนค้าง, โปรแกรมล้ม, ถอดสาย, ชื่อซ้ำ, RAW+JPEG, ภาพสด (ข้ามเองถ้ายังไม่ได้ `npm run build:camera`)
  - โปรแกรมที่แพ็กแล้ว ทั้งโหมด Event และตู้ครบรอบ: ฆ่าตัวคุมกล้องกลางงาน/กลางรอบที่จ่ายแล้ว กลับมาเองและได้รูปครบ; ปิด Photobooth แล้วไม่เหลือ process ค้าง ✅
  - ไม่มีกล้องจริง: เปิดได้ และบอกว่า digiCamControl เปิดอยู่ ✅
  - ⏳ ยังไม่ได้ทดสอบ: กล้องจริงทุกยี่ห้อ (รายการใน docs/CAMERA-BUILTIN.md) จึงยังไม่เปลี่ยนค่าเริ่มต้น; ตัวติดตั้ง 0.3.0 สร้างได้แต่ยังไม่ได้ลองลง
- อนุมัติโดย: User

### CHG-020 | 2026-12-05 | แก้โหมดตู้อ่านคำตอบ digiCamControl จริงไม่ได้ (ISS-009)
- คำขอ: "ปิดแล้วลองเลย" (ลองโหมดตู้กับ digiCamControl จริง)
- ไฟล์ที่แก้: `app/src/main/drivers/camera/digicam.ts` (`dccFetch`), `app/tests/digicamProgram.test.ts`
- ทดสอบ: 208/208 ✅, `tsc` ✅; โปรแกรมตู้ที่แพ็กแล้ว + digiCamControl 2.1.7 จริง ไม่มีกล้อง: เปิดเองแบบย่อพร้อม web server, ไม่เห็นกล้อง 60 วินาที → รีสตาร์ตครั้งเดียว, ถูกปิด → เปิดกลับ, ค้าง (หยุด process) → ปิดและเปิดใหม่หลัง ~40 วินาที ✅
- พบเพิ่ม: ISS-010 (พอร์ต 5513 เปิดให้ LAN) — ยังไม่แก้
- ⏳ ยังไม่ได้ทดสอบ: กล้องจริง (ถ่าย, ภาพสด, ตั้งค่า)
- อนุมัติโดย: User

### CHG-019 | 2026-12-05 | ตู้ kiosk ดูแลกล้องเอง + แจ้งเตือนเข้า LINE ผ่าน server
- คำขอ: "แล้วถ้าเอาไปใช้ในโปรเจค kios photobooth หละ" → "ทำเลย"
- อ้างอิง: DEC-026, CAM-7, CAM-8, ADM-4, BR-01, BR-02
- ไฟล์ที่สร้างใหม่: `app/src/main/drivers/camera/digicamProgram.ts` (ย้ายส่วนเปิดโปรแกรมจาก `tether.ts` มาใช้ร่วมกัน), `app/src/main/reporter.ts`, `server/src/alerts.ts`, `server/migrations/0002_status.sql`, `docs/ALERTS-SETUP.md`, tests 3 ไฟล์
- ไฟล์ที่แก้: `digicam.ts` (เฝ้าดู, `recover`), `machine.ts` (ตรวจซ้ำก่อน QR, state `RecoverCamera`), `index.ts`, `config.ts` + `default.json` (`camera.digicam.exe`, `timeoutsSec.recoverCamera`, `capture.retries` 1 → 2), `tether.ts`, หน้าจอ/ข้อความ, server `index.ts` (`POST /v1/status`, cron)
- ทดสอบ:
  - ตู้ 206/206 ✅ (+10), server 31/31 ✅ (+6), `tsc` ทั้งสอง ✅
  - โปรแกรมตู้ที่แพ็กแล้ว + server จริงบนเครื่องนี้ (`wrangler dev`): แจ้งปัญหาหลัง 1 นาที, ปิดปกติไม่แจ้ง, ตัดโปรแกรมทิ้ง → "ขาดการติดต่อ" ✅
  - ⏳ ยังไม่ได้ทดสอบ: digiCamControl จริงที่ตู้เปิด web server ให้และรีสตาร์ตเอง (User ใช้งานโปรแกรมอยู่ตอนทดสอบ), กล้องจริง, ส่ง LINE จริง, deploy
- อนุมัติโดย: User

### CHG-018 | 2026-12-04 | ตัวติดตั้งไฟล์เดียว (Photobooth + digiCamControl + กรอบ)
- คำขอ: "ใส่เข้าไปในโปรแกรมเราเลยได้มั้ย" → "ทำเลย"
- อ้างอิง: DEC-025, ISS-005 (ปิด), ISS-006 (ปิด)
- ไฟล์ที่สร้างใหม่: `app/installer/` (`installer.nsh`, `starter-settings.json`, `THIRD-PARTY.txt`), `app/tests/config.test.ts`, `docs/INSTALLER.md`
- ไฟล์ที่แก้: `app/package.json` + lock (เวอร์ชัน 0.2.0, รวม Templates, ตั้งค่า NSIS), `config.ts` (บอกชื่อไฟล์ที่ผิด, รับ BOM), `index.ts` (ข้อความเมื่อค่าตั้งผิด, สร้างโฟลเดอร์กล้องให้), `tether.ts` (เปิด digiCamControl แบบย่อตั้งแต่ครั้งแรกบนเครื่องใหม่), `.gitignore` (`app/vendor/`)
- นอกเหนือจากที่ขอ: แก้ ISS-006 ไปด้วย เพราะเครื่องที่ลงด้วยตัวติดตั้งต้องแก้ไฟล์ตั้งค่าผ่าน Notepad
- ทดสอบ:
  - `vitest` 196/196 ✅, `tsc` ✅
  - ตัวติดตั้งจริงบนเครื่องนี้ (แบบเงียบ): ลง 14 วินาที, กรอบ 21 (แสดง 19), เปิดโหมด studio, สร้างโฟลเดอร์กล้อง, เปิด digiCamControl, หน้า iPad ตอบ, รูปเข้าและย่อรูปได้, ค่าตั้งผิด → ข้อความ + log `config.invalid`, ถอนแล้วข้อมูลงานเดิมอยู่ครบ ✅
  - ขั้นตอน "เครื่องไม่มี digiCamControl" กับตัวติดตั้งจำลอง: ถูกเรียกเมื่อไม่มี, ข้ามเมื่อมี; ไฟล์ตั้งค่าครบ 5 กรณี ✅
  - digiCamControl 2.1.7 เปิดครั้งแรกโดยไม่มีข้อมูลเดิม: เปิดแบบย่อและตอบคำสั่ง ✅
  - ⏳ ยังไม่ได้ทดสอบ: เครื่องใหม่จริงที่ไม่เคยมี digiCamControl (ตัวติดตั้งจริงของมัน + หน้าขอสิทธิ์), หน้าต่างติดตั้งแบบปกติ, Windows 10
- อนุมัติโดย: User

### CHG-017 | 2026-12-04 | คุมกล้องจากใน Photobooth (digiCamControl เบื้องหลัง) + รูปเข้าคิวตามเวลาที่กดชัตเตอร์
- คำขอ: "เอา โปรแกรม digicamcontrol มาทำงานในโปรแกรมเรา" → "ทำเลย"
- อ้างอิง: DEC-024, DEC-022, ISS-008
- ไฟล์ที่สร้างใหม่: `app/src/main/studio/tether.ts`, `app/tests/tether.test.ts`
- ไฟล์ที่แก้: `ingest.ts` (อ่านเวลาถ่ายจาก EXIF + `ShotClock`), `studio.ts` (ใช้เวลาถ่ายเลือกคิว, ลบรูป), `index.ts` (+ log ปิดหน้าต่าง/หน้าจอค้าง), `preload`, `shared/studio.ts`, `config.ts` + `default.json` (`studio.digicamExe`), `StudioApp.tsx` + `studio.css` (แถบกล้อง, เตือนกล้องหลุด, ลบรูป)
- แก้ปัญหาที่พบ: digiCamControl รับไฟล์ลงที่พักก่อนแล้วค่อยคัดลอกลงโฟลเดอร์ ถ้าถ่ายรัวแล้วกดคิวถัดไปทันที รูปท้ายจะเข้าคิวผิด → ใช้เวลาถ่ายที่กล้องบันทึก โดยชดเชยนาฬิกากล้องที่ไม่ตรงให้เอง (รูปที่ไม่มีเวลาใน EXIF ใช้เวลาที่ไฟล์เกิดตามเดิม)
- ผลกระทบ: เฉพาะโหมด studio บน Windows; digiCamControl จะเปิดแบบย่อเสมอ รวมถึงเมื่อเปิดใช้เอง
- ทดสอบ:
  - `vitest` 192/192 ✅ (+16) กับ digiCamControl จำลอง, `tsc` ✅
  - กับ digiCamControl 2.1.7 จริงบนเครื่องนี้ (ไม่มีกล้อง): ตอบคำสั่ง, เปิดเองแบบย่อและไม่แย่งหน้าจอ, ปิดแล้วเปิดกลับเอง, ไม่เปิดซ้อน ✅
  - หน้าจอแถบกล้อง: ปรับ shutter, ถ่ายจากคอม, เตือนกล้องหลุด (ข้อมูลจำลอง) ✅
  - ⏳ ยังไม่ได้ทดสอบกับกล้องจริง: กดชัตเตอร์ที่กล้องแล้วรูปเข้าเอง, ตั้งโฟลเดอร์, ปรับ shutter/F/ISO, ถ่ายรัว
- อนุมัติโดย: User

### CHG-016 | 2026-12-04 | ไฟล์เปิดโปรแกรม `start-photobooth.cmd`
- คำขอ: "ขอดูตัวโปรแกรมหน่อย เปิดยังไง"
- สิ่งที่เปลี่ยน: ดับเบิลคลิกแล้ว build และเปิดโปรแกรมตาม `local.json`; ตั้งเครื่องนี้เป็นงานทดลอง `demo`
- ทดสอบ: เปิดจากไฟล์นี้ หน้าต่างขึ้นและ log `studio.start` ✅
- อนุมัติโดย: User

### CHG-015 | 2026-12-04 | Deploy เว็บรับรูปของแขกขึ้น Cloudflare
- คำขอ: "ทำเลย" → User เปิดใช้ R2 ("ทำแล้ว")
- อ้างอิง: DEC-021, DEC-023, CHG-014
- สิ่งที่ทำ: สร้าง R2 bucket `photobooth-gallery`, กฎลบอัตโนมัติ 30 วัน (`delete-after-30-days`), deploy https://photobooth-gallery.photobooth-payments.workers.dev, สุ่ม `UPLOAD_KEY` → Worker secret + `studio.share` ใน `app/config/local.json` ของเครื่องนี้ (ไม่ขึ้น git, ไม่แสดงในแชท)
- ไม่มีการแก้โค้ด; ไฟล์ที่แก้: docs
- ทดสอบกับเว็บจริง: อัปโหลดไม่มีรหัส → unauthorized ✅; โปรแกรมจริงสั่งพิมพ์ 1 คิว (รูปสร้างขึ้น ไม่มีคนจริง) → ขึ้นเว็บครบ 5 รูปใน 9 วินาที ✅; โหลดได้ทุกไฟล์ ✅; 50 คน = 300 คำขอ พลาด 0 กลาง 0.13 วินาที ✅; 1 คิวใช้ 5.9 MB (รูปจริงอาจใหญ่กว่า)
- พบ ISS-008 (หน้าจอคอมไม่มีปุ่มคิวในการเปิด 1 ครั้ง — ทำซ้ำไม่ได้ใน 38 ครั้ง)
- ✅ User ยืนยัน 2026-12-04: สแกนป้ายทดสอบแล้วบันทึกรูปลงมือถือได้ (ไม่ได้ระบุรุ่นมือถือ/ทางที่สแกน)
- ⏳ ยังไม่ได้ยืนยันแยก: iPhone, Android และ LINE ครบทุกทาง — งาน `phone-test` คิว 1 ยังอยู่บนเว็บให้ลอง
- อนุมัติโดย: User

### CHG-014 | 2026-12-04 | เว็บรับรูปของแขกด้วยเลขคิว + อัปโหลดจากคอม + ป้าย QR
- คำขอ: "เว็บรับรูปของแขก"
- อ้างอิง: DEC-021, DEC-023; SHR-1..4
- ไฟล์ที่สร้างใหม่: `gallery/` (Worker, หน้าเว็บ `public/index.html`, test), `app/src/main/studio/share.ts` (คิวอัปโหลด), `sign.ts` (ป้าย QR 4×6), `app/tests/share.test.ts`, `docs/GALLERY-SETUP.md`
- ไฟล์ที่แก้: `app/src/main/index.ts`, `preload/index.ts`, `shared/studio.ts`, `config.ts` + `default.json` (`studio.share`), `StudioApp.tsx` + `studio.css` (สถานะขึ้นเว็บ, ลบคิวออกจากเว็บ, สร้างป้าย), `app/package.json` (+qrcode-generator)
- ผลกระทบ: ถ้าไม่ตั้ง `studio.share` ทุกอย่างทำงานเหมือนเดิมและไม่มีรูปขึ้นเว็บ
- ทดสอบ:
  - `vitest` app 176/176, gallery 6/6, `tsc` ✅: เน็ตหลุดแล้วส่งต่อเองไม่ซ้ำ, รูปเสียไม่ค้างคิวอื่น, ลบคิวแล้วไฟล์หายจริง, ย้ายคิว, restart ลิงก์เดิม, อัปโหลดโดยไม่มีรหัสถูกปฏิเสธ
  - ครบวงจรบนเครื่อง (โปรแกรมจริง + `wrangler dev` + R2 จำลอง): พิมพ์ 2 คิวตอนเว็บดับ → ขึ้นเองเมื่อกลับมา; หน้ามือถือ 390×844; เลขไทย; บันทึกรูปทั้ง 2 แบบ (จำลอง); รูปโหลดพลาดกลับมาเอง
  - QR: ถอดรหัสจากภาพป้ายได้ ทั้งเล็ก เอียง และถูกบังบางส่วน
  - 500 คนใน 5 วินาที = 3,000 คำขอ พลาด 0 (เครื่องจำลองบนคอมนี้ ไม่ใช่ Cloudflare จริง)
  - ⏳ ยังไม่ได้ทดสอบ: Cloudflare/R2 จริง, การบันทึกรูปบน iPhone/Android จริง, การสแกนผ่าน LINE
- อนุมัติโดย: User

### CHG-013 | 2026-12-04 | โหมด studio: กดคิวก่อนถ่าย + หน้าเลือกกรอบบน iPad
- คำขอ: "คนถ่ายกดคิว ถ่ายรูป 3-5 รูป …", "ipad แค่เลือกกรอบ กล้อง DSLR ถ่ายเข้า โปรแกรม", "อยากจะมีกรอบ 3-5 แบบ"
- อ้างอิง: DEC-022
- ไฟล์ที่สร้างใหม่: `app/src/main/studio/remote.ts` (server สำหรับ iPad), `app/src/renderer/src/studio/FramePicker.tsx`, `FrameApp.tsx`, `app/tests/remote.test.ts`
- ไฟล์ที่แก้: `app/src/shared/studio.ts`, `app/src/main/studio/studio.ts` (คิว, ย้ายรูป, กรอบของงาน), `ingest.ts` (เวลาที่ไฟล์เกิด), `StudioApp.tsx` + `studio.css` (หน้าถ่ายรูป, ตั้งค่า), `app/src/main/index.ts`, `preload/index.ts`, `renderer/src/main.tsx`, `index.html` (viewport), `config.ts` + `default.json` (`studio.port` 8088), `tests/studio.test.ts`
- ผลกระทบ: หน้าเลือกรูปทีละช่องแบบ CHG-012 ถูกแทนที่; kiosk/event ไม่เปลี่ยน; ไม่มี library ใหม่
- ทดสอบ:
  - `vitest` 166/166 ✅, `tsc` ✅: รูปสุดท้ายอยู่คิวเดิมแม้กดคิวถัดไปก่อนไฟล์ถูกอ่าน, กดเบิ้ลเลขไม่ข้าม, ย้ายรูป, เปิดคิวเก่า, restart; iPad: ไม่มี PIN ไม่เห็นรูป, คำสั่งอื่นถูกปฏิเสธ, ใส่ PIN ผิดถูกล็อก, host/origin แปลกปลอม, พอร์ตชน
  - แอปจริง + เบราว์เซอร์ขนาด iPad (1180×820 และ 820×1180): เปิดคิว → 4 รูปเข้าคิว 001 → เลือกกรอบจาก 5 แบบ → พิมพ์ 2 ใบ → ไปคิว 002 เอง; ปิดคอมแล้วเปิดใหม่ → ต่อกลับเองไม่ต้องใส่ PIN
  - ⏳ ยังไม่ได้ทดสอบ: iPad / Safari จริงผ่าน Wi-Fi (รวม Windows Firewall), DSLR จริง, DS-RX1
- อนุมัติโดย: User

### CHG-012 | 2026-12-04 | โหมด studio รอบ 1: ดึงรูปจากโฟลเดอร์กล้อง, หน้าจอทีมงาน, คิวพิมพ์
- คำขอ: "อยากทำ Program Photobooth Event ก่อน …" → เลขคิวแทนแกลเลอรีรวม → "ไม่ต้องมีรหัส แล้วจะมีตรงไหน Error ได้มั้ย ถ้าคนในงานเยอะ"
- อ้างอิง: DEC-020, DEC-021
- ไฟล์ที่สร้างใหม่: `app/src/shared/studio.ts`, `app/src/main/studio/ingest.ts`, `app/src/main/studio/studio.ts`, `app/src/renderer/src/studio/StudioApp.tsx`, `studio.css`, `app/tests/studio.test.ts`, `docs/STUDIO-SETUP.md`
- ไฟล์ที่แก้: `app/src/main/index.ts` (เลือกโหมด, `booth://studio/`, เปิดโปรแกรมซ้อนไม่ได้), `app/src/main/compose.ts` (`composeLargePhotos`, `freeImages` — `composeToFile` เดิมไม่เปลี่ยน), `app/src/main/config.ts` + `default.json` (`studio`), `app/src/shared/types.ts`, `app/src/preload/index.ts`, `app/src/renderer/src/main.tsx`
- ผลกระทบ: ทุกโหมดเปิดโปรแกรมได้ทีละ 1 หน้าต่าง; kiosk/event ทำงานเหมือนเดิม
- ทดสอบ:
  - `vitest` 151/151 ✅ (+23): ไฟล์เขียนไม่เสร็จ, ไฟล์เสีย, ชื่อซ้ำ, โฟลเดอร์ย่อยตามวันที่, โฟลเดอร์กล้องหาย, ดิสก์เขียนไม่ได้, กดพิมพ์ 2 ครั้ง, กระดาษหมด, พิมพ์พลาด 1 งาน, ปิดกลางคิว, state.json เสีย, ประกอบรูปแบบใหม่ได้ภาพเท่าแบบเดิม; `tsc` ✅
  - แอปจริง + รูป 24 MP: 200 รูปเข้าพร้อมกัน → เข้าครบใน ~47 วินาที (รูปแรก ~2 วินาที); 60 งาน × 6 รูป → ครบใน ~100 วินาที (~1.6 วินาที/งาน); หน้าจอตอบสนองช้าสุด 66 ms
  - หน่วยความจำ: ครั้งแรกพุ่ง 2.8 GB → แก้แล้วแกว่ง 0.8–1.8 GB และไม่โตขึ้นตลอด 160 งาน
  - ปิดโปรแกรมแบบบังคับตอนเหลือ 13 งาน → เปิดใหม่พิมพ์ครบ 181 งาน ไม่ซ้ำ
  - EXIF: รูปแนวตั้งจากกล้องหมุนถูก
  - ⏳ ยังไม่ได้ทดสอบ: DSLR จริงผ่าน digiCamControl/EOS Utility, DNP DS-RX1 (ยังเป็นปริ้นเตอร์จำลอง)
- อนุมัติโดย: User

### CHG-011 | 2026-11-21 | Deploy server ระบบจ่ายเงินขึ้น Cloudflare (ยังไม่มี Omise key)
- คำขอ: "ทำให้เลยได้มั้ย" → User สมัคร Cloudflare + กด Allow ให้ `wrangler login` → "Deploy เลย"
- อ้างอิง: DEC-018, CHG-010
- สิ่งที่ทำ:
  - `npx wrangler d1 create photobooth` (APAC) → `server/wrangler.jsonc` ใส่ `database_id` จริง
  - `wrangler d1 migrations apply photobooth --remote` (0001_init.sql)
  - `wrangler deploy` → https://photobooth-payments.photobooth-payments.workers.dev (subdomain workers.dev ตั้งอัตโนมัติ = `photobooth-payments`), cron ทุก 1 นาที
  - ลงทะเบียนตู้ `dev-laptop` (`add-booth.mjs --remote`) → key อยู่ใน `app/config/local.json` ของเครื่องนี้เท่านั้น (ไม่ขึ้น git, ไม่แสดงในแชท); provider ยังเป็น `mock`
- ไฟล์ที่แก้: `server/wrangler.jsonc`, `docs/SERVER-SETUP.md`, `docs/HANDOFF.md`
- ทดสอบ (server จริง): ไม่มี key → 401 ✅; webhook ตอนยังไม่ตั้ง secret → `webhook_secret_not_set` ✅; key ของ `dev-laptop` → `/v1/prices` = 1:130 2:250 3:375 4:500 ✅; `/v1/health` = ok:false "OMISE_SECRET_KEY not set", "OMISE_WEBHOOK_SECRET not set" ✅ (ถูกต้องตามสถานะ)
- ⏳ ยังไม่ได้ทดสอบ: การจ่ายเงินจริงผ่าน Omise (รอ User สมัคร Omise)
- อนุมัติโดย: User

### CHG-010 | 2026-11-21 | server ตรวจการจ่ายเงิน (Cloudflare Workers) + ตู้ใช้ provider `server`
- คำขอ: "ให้ทำระบบเช็คเรื่องการเงินให้ดีก่อนโดยเช็คกับทาง gateway ก่อน" → "แบบ A มี server" → Cloudflare Workers → "อนุมัติ"
- อ้างอิง: DEC-018, DEC-019; PAY-1, PAY-2, PAY-3, PAY-7, PAY-8, ADM-7
- ไฟล์ที่สร้างใหม่:
  - `server/` — `src/index.ts` (routes, refresh จาก Omise, reconcile cron), `src/verify.ts` (กติกาเงิน, ลายเซ็น), `src/omise.ts`, `src/hub.ts` (Durable Object WebSocket), `src/env.ts`, `migrations/0001_init.sql`, `wrangler.jsonc`, `vitest.config.mts`, `test/payments.test.ts`, `test/helpers.ts`, `test/setup.ts`, `scripts/add-booth.mjs`, `scripts/mock-omise.mjs` (ทดสอบบนเครื่องเท่านั้น), `package.json`, `tsconfig.json`, `.gitignore`, `worker-configuration.d.ts` (สร้างจาก `wrangler types`)
  - `app/src/main/drivers/payment/server.ts`, `app/tests/payment.test.ts`, `docs/SERVER-SETUP.md`
- ไฟล์ที่แก้: `app/src/main/drivers/payment/index.ts` (`health`, `qty`, `qrImage`, `claim`, `unclaimed`), `app/src/main/machine.ts` (เช็คระบบจ่ายเงินก่อนหน้าจ่ายเงิน, ส่ง qty, claim, log รายการรอชดเชยตอนเริ่ม), `app/src/main/index.ts`, `app/src/main/config.ts` + `app/config/default.json` (`payment.server`), `app/src/shared/types.ts`, `app/src/renderer/src/screens/Payment.tsx` + `styles.css` (QR จริง)
- ผลกระทบ: provider `mock` ยังเป็นค่าเริ่มต้น (เครื่องนี้ยังใช้ mock); โหมด kiosk กับ provider `server` ต้องมีอินเทอร์เน็ตถึงจะรับเงินได้
- ทดสอบ:
  - server `vitest` 25/25 ✅ (Workers runtime + D1 จำลอง): กติกาเงิน (ยอด 12999 / 130 แทน 13000 / สกุลเงิน / id / metadata / paid=false → mismatch), ลายเซ็น (ถูก, 2 ลายเซ็นตอนหมุน secret, body ถูกแก้, secret ผิด, เวลาเก่า), auth ตู้, health (Omise ล่ม → 503), ราคา (1 ใบ = 13000 สตางค์, 2 ใบ = 25000, ราคาไม่ตรง → 409 ไม่เรียก Omise), webhook ลายเซ็นถูกแต่ Omise ยัง pending → ไม่จ่าย, webhook ซ้ำ, สถานะสุดท้ายไม่เปลี่ยน, webhook หาย → poll/cron เจอ, cron ปิดรายการค้าง, จ่ายหลังยกเลิก → unclaimed, ตู้ B ดูรายการตู้ A ไม่ได้, WebSocket push
  - ตู้ `vitest` 128/128 ✅ (+14), `tsc` ✅ ทั้ง app และ server
  - ครบวงจรบนเครื่อง (ตู้จริง + `wrangler dev` + Omise จำลอง ขับผ่าน CDP): จ่าย + webhook → ตู้ปลดล็อก 0.45 วินาที (WebSocket 101 ผ่าน header auth); webhook หาย → 1.3 วินาที (ตู้ถาม server); ยกเลิกแล้วจ่าย → ตู้ `payment.orphan` + server unclaimed (`cancelRequested: true`); เปิดตู้ใหม่ → log `payment.unclaimed` count 1; ปิด server → `PAYMENT_NOT_READY` (เดิมรอ 10 วินาที → ลด timeout health เป็น 5 วินาที)
  - ⏳ **ยังไม่ได้ทดสอบ: Cloudflare จริง, Omise test mode จริง** (ต้องมีบัญชี — docs/SERVER-SETUP.md ข้อ ข.)
- อนุมัติโดย: User

### CHG-009 | 2026-11-20 | ถ่ายใหม่ (CAM-5) + ไดรเวอร์ digiCamControl ตั้ง shutter/F (CAM-1) + แก้ webcam ถ่ายไม่ได้ (ISS-007) + ทดสอบ installer
- คำขอ: "ทำเลย เรื่องการถ่ายถ้าไม่ถูกใจรูป กด cancel แล้วถ่ายใหม่ด้วย อยากให้สามารถเข้าถึงกับตั้ง speed shutter F ของกล้องด้วย" → แผน 1 + 2 → "setup แล้ว ให้เขียนไปก่อน … ตอนนี้เชื่อมต่อเป็นโหมด webcam ก่อน"
- อ้างอิง: DEC-016, DEC-017, ISS-005, ISS-006, ISS-007; CAM-1, CAM-5, CAM-9
- ไฟล์ที่สร้างใหม่: `app/src/main/drivers/camera/digicam.ts`, `app/tests/digicam.test.ts`, `docs/DIGICAM-SETUP.md`
- ไฟล์ที่แก้:
  - retake: `app/src/shared/types.ts` (`ACCEPT_SHOT`, `RETAKE`, `SessionView.retakesLeft`), `app/src/main/machine.ts` (`acceptShot`, `retakeShot`, URL `?r=N` กันรูปเก่าค้าง cache), `app/src/main/session.ts` (`cancelCapture` → `captures_canceled/NN-rK.jpg`), `app/src/main/config.ts` + `app/config/default.json` (`capture.maxRetakes` 1, `timeoutsSec.review` 2 → 8), `app/src/renderer/src/screens/Capture.tsx` (ปุ่ม "ถ่ายใหม่ (เหลือ N)" / "ใช้รูปนี้"), `strings.ts`, `styles.css`
  - digicam: `app/src/main/drivers/camera/index.ts` (`liveViewSource` 'digicam', `CameraStatus.exposure`), `app/src/main/config.ts` + `default.json` (`camera.digicam`, ตรวจ `camera.driver`), `app/src/main/index.ts` (เลือกไดรเวอร์, `booth://liveview/frame.jpg`), `app/src/renderer/src/liveview.tsx` (live view จาก digiCamControl), `app/src/main/machine.ts` (log `camera.ready.exposure`)
  - ISS-007: `app/src/renderer/src/liveview.tsx` (ก่อนถ่ายเปิดกล้องใหม่ถ้า stream หลุด + รอเฟรมสูงสุด 3 วินาที; live view เปิดใหม่ทุก 2 วินาทีถ้าหลุด; error บอกสาเหตุ), `app/src/main/index.ts` (timeout `camera:grab` 5 → 10 วินาที)
  - tests: `app/tests/helpers.ts`, `machine.test.ts` (+5), `units.test.ts` (+2)
- ผลกระทบ: หน้า Review ไม่ข้ามเองใน 2 วินาทีแล้ว (8 วินาที หรือกด "ใช้รูปนี้"); 1 รอบอาจยาวขึ้นสูงสุด ~(8 + 5) วินาทีต่อการถ่ายใหม่ 1 ครั้ง
- ทดสอบ:
  - `vitest` 114/114 ✅ (+16: retake 5, store/config 2, digicam 9 — เซิร์ฟเวอร์จำลอง: ไม่ได้เปิดโปรแกรม, ไม่มีกล้อง, ตั้ง shutter/F/ISO + อ่านกลับ, ค่าไม่ถูกต้อง → บอกค่าที่รองรับ, ถ่าย → ย้ายไฟล์, RAW → error, timeout); `tsc` ✅
  - แอปจริง (Windows, webcam Integrated Camera, ขับผ่าน Chrome DevTools Protocol): กด "ถ่ายใหม่" ช็อต 1 → ได้ `captures_canceled/01-r1.jpg` + รูปใหม่ (`?r=1`); ปิด stream กล้องระหว่างนับถอยหลังช็อต 2 → ยังถ่ายได้; ครบ 3 ช็อต → ShowQR ✅; ปุ่มแสดง "ถ่ายใหม่ (เหลือ 1)", "ใช้รูปนี้ ถ่ายต่อ (8)", ช็อตสุดท้าย "ใช้รูปนี้ (8)" ✅
  - แอปจริงโหมด `digicam` โดยไม่เปิด digiCamControl → DeviceError ก่อนจ่ายเงิน + log บอกวิธีเปิด web server ✅
  - installer: `npm run dist:win` ✅ (`Photobooth Setup 0.1.0.exe` 131 MB, มี `skia.win32-x64-msvc.node` ใน `app.asar.unpacked`); `win-unpacked\Photobooth.exe` + `local.json` ตั้ง templatesDir → โหลด 21/19, เข้า SelectPayment ✅ (พบ ISS-005, ISS-006)
  - ⏳ **ยังไม่ได้ทดสอบ: digiCamControl กับกล้องจริง** — User ทดสอบตาม docs/DIGICAM-SETUP.md แล้วส่ง log `camera.ready` / `capture.failed`
  - ⏳ ยังไม่ได้ทดสอบบน Mac, ยังไม่ได้ติดตั้ง installer ลงเครื่องจริง (ทดสอบแค่ `win-unpacked`)
- อนุมัติโดย: User

### CHG-008 | 2026-11-20 | ตั้งเครื่อง Windows + ทดสอบ test/แอปบน Windows ครั้งแรก
- คำขอ: "เริ่มข้อ ก" (ตั้งเครื่อง Windows ตาม HANDOFF: install → test → dev)
- อ้างอิง: ISS-001, ISS-002, ISS-004, DEC-011 (@napi-rs/canvas บน Windows)
- เครื่อง: Windows 11, Node v22.23.2, npm 12.0.2, git 2.54.0 (Mac ใช้ Node v26.13.1 — รุ่นต่างกัน); repo clone ไว้ที่ `D:\AI Project\PhotoboothCaponly`
- ไฟล์ที่แก้: `app/tests/machine.test.ts` (ใช้ `basename`/`join` จาก `node:path` แทน path `/` ตายตัว — แก้ test เท่านั้น ไม่แตะโค้ดแอป), `docs/ISSUES.md` (ISS-004, อัปเดต ISS-002), `docs/HANDOFF.md`
- ผลกระทบ: ไม่มีต่อโค้ดแอป
- ทดสอบ:
  - `npm install` ✅ (363 packages; ได้ `@napi-rs/canvas-win32-x64-msvc`); ISS-002 เกิดซ้ำ → `node node_modules/electron/install.js` → `npx electron --version` = v45.4.1 ✅
  - `npm test` ก่อนแก้ 97/98 ❌ (ISS-004) → หลังแก้ 98/98 ✅; `npm run typecheck` ✅
  - `npm run dev` (kiosk, ไดรเวอร์ mock) ✅: `templates.loaded` count 21 / visible 19; User กดครบ flow Idle → PromptPay 1 ใบ → จำลองจ่าย → กรอบ `4x6-601` → ถ่าย 6 ช็อต → Compose (~0.15 วินาที) → Print → ShowQR → Idle; ได้ `<sessionId>-print4x6.jpg` 2400×3600 (เปิดดูแล้ว ตรงกรอบ), mock-printer 1 ไฟล์, session.json `paid` 130 / `printed` 1 ใบ; ไม่มี log ระดับ error
  - log `capture.low_resolution` (mock 800×1200, ขยาย ×1.27) เป็นคำเตือนปกติของกล้อง mock
  - ⏳ ยังไม่ได้รันซ้ำบน Mac; ยังไม่ได้ทดสอบ installer (`npm run dist:win`) และ webcam จริง
- อนุมัติโดย: User

### CHG-007 | 2026-11-20 | ขึ้นโค้ดบน GitHub เพื่อย้ายไปทำงานบน Windows
- คำขอ: "ย้ายไปทำใน window" → เลือกวิธี GitHub; User ยืนยันให้ repo เป็น **public** หลังได้รับคำเตือน (ข้อมูลธุรกิจใน PRD, Templates, ชื่อ/อีเมลใน commit)
- อ้างอิง: -
- สิ่งที่เปลี่ยน: เพิ่ม remote `origin` = https://github.com/kotchanat1-web/PhotoboothCaponly.git; push `main` (User ล็อกอินด้วย token เอง — AI ไม่ได้เห็น token)
- ไม่ได้ขึ้น: `EDSDK/` (ไม่อยู่ใน git), `app/config/local.json` (อยู่ใน .gitignore), `node_modules`
- ทดสอบ: `git ls-remote origin` → `refs/heads/main` = `9507a8b` ตรงกับเครื่อง ✅; GitHub API เห็น `.gitignore`, `Templates` (21 โฟลเดอร์), `app`, `docs` ✅
- อนุมัติโดย: User

### CHG-006 | 2026-11-19 | M1-3w: กล้องแบบ webcam (W1 USB webcam + W2 Canon EOS 70D ผ่าน EOS Webcam Utility)
- คำขอ: "W1 W2 ทำเลย" / "ลอง test เป็น webcam ก่อน รองรับระบบ webcam ของ canon EOS 70D ด้วย"
- อ้างอิง: DEC-015, DEC-004, CAM-2, CAM-9
- ไฟล์ที่สร้างใหม่: `app/src/shared/camera.ts` (เลือกกล้องตามชื่อ, หมุน, คำนวณการขยายภาพ), `app/tests/camera.test.ts`, `docs/WEBCAM-SETUP.md`
- ไฟล์ที่แก้: `app/src/renderer/src/liveview.tsx` (stream กล้องตัวเดียวใช้ร่วมกันตั้งแต่ตรวจอุปกรณ์ → live view → ถ่าย, ปิดเมื่อกลับ Idle; เลือกกล้องตาม `deviceLabel`; ขอสูงสุด 4K; หมุนภาพทั้งตอนแสดงและตอนบันทึก; mirror เฉพาะตอนแสดง), `app/src/renderer/src/App.tsx`, `app/src/renderer/src/screens/Capture.tsx`, `app/src/main/machine.ts` (log `camera.ready` + เตือน `capture.low_resolution`), `app/src/main/drivers/camera/index.ts`, `app/src/main/drivers/camera/frameCamera.ts`, `app/src/main/index.ts` (probe timeout 15 วินาที), `app/src/main/config.ts`, `app/config/default.json` (`camera.rotation`, `camera.webcam`), `app/src/shared/types.ts`, docs: DECISIONS (DEC-015), PRD (v1.4), HANDOFF
- ผลกระทบ: หน้าถ่ายรูปใช้ canvas แสดง live view ทั้ง mock และ webcam
- ทดสอบ:
  - `vitest` 98/98 ✅ (+14): เลือกกล้องตามชื่อ / ไม่เจอ → ไม่แอบใช้ตัวอื่น / ไม่เลือกไมค์, หมุน 90/180/270, ตัวอย่างที่รู้คำตอบ (1920×1080 → ช่อง 1030×1530 ต้องขยาย ×1.42; 1080×1920 พอ; 4K พอสำหรับช่อง 1447×1950), config rotation, log camera.ready, เตือนความละเอียด (ไม่บล็อก)
  - `tsc` ✅, `electron-vite build` ✅
  - ❌/⏳ รันกับ webcam ของ Mac: ตรวจกล้องหมดเวลา (`camera:probe timed out`) — macOS camera permission ของ Electron = `not-determined` ต้องให้ User กด "อนุญาต" เอง → **ยังไม่ได้ทดสอบกับกล้องจริง**
  - ⏳ W2 กับ EOS 70D บนตู้ Windows — User ทดสอบตาม docs/WEBCAM-SETUP.md
- อนุมัติโดย: User

### CHG-005 | 2026-11-19 | M1-2: นำเข้ากรอบเดิม + ประกอบรูป 600dpi + พิมพ์ผ่าน mock
- คำขอ: แผน M1-2 (อนุมัติแล้ว)
- อ้างอิง: DEC-011, DEC-012, DEC-013, DEC-014; TPL-1, TPL-3, TPL-6, IMG-3, PRN-4, PRN-8
- ไฟล์ที่สร้างใหม่: `app/src/main/templates.ts`, `app/src/main/compose.ts`, `app/tests/templates.test.ts`, `app/tests/compose.test.ts`, `app/tests/previewMatch.ts`
- ไฟล์ที่แก้: `app/src/main/machine.ts` (state Compose → Print, ใช้กรอบจริง, PRN-8), `app/src/main/index.ts` (โหลดกรอบ, booth://print และ booth://template), `app/src/main/session.ts` (print record, sessionDir), `app/src/main/config.ts` + `app/config/default.json` (ลบกรอบตัวอย่าง, เพิ่ม timeout compose/print, event.printCopies, paths.templatesDir), `app/src/shared/types.ts`, `app/src/renderer/**` (หน้าเลือกกรอบใช้ preview.png, หน้า Compose/Print, ShowQR แสดงรูปประกอบแล้ว), `app/tests/machine.test.ts`, `app/tests/units.test.ts`, `app/tests/helpers.ts`, `app/package.json` (+@napi-rs/canvas)
- commit แยก: `c012d29` เพิ่ม `Templates/` (DEC-014)
- สิ่งที่เปลี่ยน: ถ่ายครบ → ประกอบรูปลงกรอบจริง → พิมพ์ (mock) ตามจำนวนใบ → ShowQR
- ผลกระทบ: flow หลังถ่ายเพิ่ม 2 state; กรอบตัวอย่าง 3 แบบเดิมถูกแทนด้วยกรอบจริง
- ทดสอบ:
  - `vitest` 84/84 ✅ — นำเข้า 21 กรอบไม่มี error, Id ไม่ซ้ำ (XML เดิมซ้ำจริง 3 ชุด), จำนวนช่อง/มุมหมุนตรง XML, กรอบเทศกาลถูกซ่อน, crop แบบ cover ตัวอย่างที่รู้คำตอบ (800×1200 → ช่อง 1030×1530 = 1030×1545, ตัดบน-ล่าง 7.5 px)
  - เทียบตำแหน่งช่องกับ preview.png ของระบบเดิม **ทุกกรอบ**: ทุกช่อง ≥ 0.975 (ต่ำสุด 0.980, ส่วนใหญ่ ≥ 0.99) ✅ — ยืนยันว่าหมุนรอบจุดกลางช่องถูกต้อง (ที่เคยเป็น *(อนุมาน)*)
  - negative control: ไม่หมุน / หมุนกลับทิศ / เลื่อน 30 px → ตรวจจับได้ ✅ — ข้อจำกัด: กรอบที่ overlay อยู่บนรูป การเลื่อนเล็กน้อยที่ถูก overlay บังจะตรวจไม่ได้ (และไม่เห็นในรูปพิมพ์เช่นกัน)
  - ประกอบรูป 4×6 / 2×6 ได้ขนาด 2400×3600 / 1200×3600, ใช้เวลา ~120–130 ms ในแอปจริง (เป้า < 15 วินาที) ✅
  - machine: พิมพ์ = จำนวนใบที่จ่าย (2), event พิมพ์ตาม printCopies, ประกอบรูปพลาด → Error แบบ paid ไม่พิมพ์, พิมพ์พลาด/ค้าง → Error + print status failed เก็บไฟล์ไว้พิมพ์ซ้ำ ✅
  - รันแอปจริงบน Mac: kiosk (กรอบ 2×6-02 มีช่องหมุน, 2 ใบ → mock printer ได้ 2 ไฟล์) และ event (4×6-601 6 ช็อต, 1 ใบ) ครบ flow ✅ พร้อมภาพหน้าจอ
  - แก้ระหว่างทาง: หน้า ShowQR ล้นจอที่หน้าต่าง 1280×720 → จัดรูปกับ QR เป็นแถวเดียว ✅
  - ⏳ ยังไม่ได้ทดสอบ: @napi-rs/canvas บน Windows และใน installer (electron-builder)
- อนุมัติโดย: User

### CHG-004 | 2026-11-19 | แก้ ISS-003: log ชื่อ event ถูกเขียนทับ + ลด noise
- คำขอ: User อนุมัติแผน "แก้ ISS-003"
- อ้างอิง: ISS-003
- ไฟล์ที่แก้: `app/src/main/machine.ts` (`dispatch()`), `app/src/main/logger.ts` (เพิ่ม `formatLogLine()`), `app/tests/units.test.ts` (+2 test)
- สิ่งที่เปลี่ยน: UI event log เป็น `{"event":"ui.event","ui":"TOUCH"}`; ไม่ log ACTIVITY; data ทับ ts/level/event ไม่ได้
- ผลกระทบ: เฉพาะรูปแบบ log — ไม่กระทบ state machine
- ทดสอบ: `vitest` 39/39 ✅, `tsc` ✅; รันแอปจริง (event mode) → log 33 บรรทัด เป็น JSON ถูกต้องทุกบรรทัด, `ui.event` แสดงชื่อถูกต้อง, ACTIVITY 0 บรรทัด ✅
- อนุมัติโดย: User

### CHG-003 | 2026-11-19 | M1-1 ส่วนที่ 2: โครงแอป Electron + state machine + mock drivers + UI
- คำขอ: แผน M1-1 (อนุมัติแล้ว)
- อ้างอิง: DEC-003..010, ISS-001 (แก้แล้ว), ISS-002 (ใหม่ — แก้แล้ว)
- ไฟล์ที่สร้างใหม่ (ทั้งหมดใน `app/`):
  - `package.json`, `package-lock.json`, `tsconfig.json`, `electron.vite.config.mts`, `vitest.config.mts`
  - `config/default.json` — โหมด, ราคา 130/250/375/500, timeout ต่อหน้า, ไดรเวอร์, กรอบตัวอย่าง 3 แบบ
  - `src/shared/types.ts` — ชื่อ state, Snapshot, UiEvent
  - `src/main/` — `index.ts` (Electron + protocol `booth://` + IPC), `machine.ts` (state machine), `config.ts`, `pricing.ts`, `session.ts` (session.json + captures/), `logger.ts` (JSON log รายวัน, ลบ > 30 วัน), `rpc.ts`
  - `src/main/drivers/` — `camera` (interface + FrameCamera: mock/webcam), `printer` (interface + mock), `payment` (interface + mock), `relay` (interface + frame ตามโปรโตคอลเดิม + mock + none)
  - `src/preload/index.ts`, `src/renderer/` (React: Idle, CheckDevices, DeviceError, SelectPayment, SelectQty, CreatingCharge, WaitPayment, ConfirmCancel, SelectTemplate, Instruction, Countdown/Shooting/Review, ShowQR, Error)
  - `tests/` — `machine.test.ts`, `units.test.ts`, `helpers.ts`
- สิ่งที่เปลี่ยน: แอปเดินครบ flow ทั้งโหมด kiosk และ event ด้วยไดรเวอร์จำลอง
- ผลกระทบ: ไม่มีโค้ดเดิม
- ทดสอบ:
  - `npx vitest run` → 37/37 ผ่าน ✅ (ทุก transition, ราคา 1→130 2→250 3→375 4→500, CAM-8 กล้อง/ปริ้นเตอร์ไม่พร้อม → ไม่เข้าหน้าจ่ายเงิน, CAM-7 power-cycle, PAY-3 ยืนยันยกเลิก, จ่ายระหว่างหน้ายืนยันยกเลิก → นับ, จ่ายหลังยกเลิก → บันทึก orphan, timeout ทุกหน้า, ถ่ายพลาด → retry → Error แบบ paid, relay frame CH2 ON = `333c000000020172`)
  - `tsc --noEmit` ผ่าน ✅, `electron-vite build` ผ่าน ✅
  - รันแอปจริงบน Mac (Electron 45.4.1) ด้วยสคริปต์คลิกอัตโนมัติ: โหมด kiosk ครบ flow (จ่าย 2 ใบ 250 บาท → ยกเลิก → ไม่ยกเลิก → จ่าย (mock) → กรอบ 2×6 → ถ่าย 3 ช็อต → ShowQR → Idle) ✅ ได้ `captures/01..03.jpg` (JPEG 800×1200) + `session.json` status completed/paid; โหมด event ข้ามการจ่ายเงิน ครบ flow ✅ `payment: null`
  - ⏳ ยังไม่ได้ทดสอบ: ไดรเวอร์ `webcam` (ต้องให้ User อนุญาตกล้องบน macOS), โหมดเต็มจอ/kiosk (`window.kiosk`), การทำ installer Windows
- อนุมัติโดย: User

### CHG-002 | 2026-11-19 | M1-1 ส่วนที่ 1: git init + DEC-007..010 + PRD v1.2
- คำขอ: วางแผน M1 → User อนุมัติแผน M1-1
- อ้างอิง: DEC-007, DEC-008, DEC-009, DEC-010, ISS-001
- ไฟล์ที่แก้: `docs/DECISIONS.md`, `docs/PRD.md` (หัวข้อ 8, v1.1 → v1.2), `docs/ISSUES.md` (ISS-001 → 🟡), `docs/HANDOFF.md`
- ไฟล์ที่สร้างใหม่: `.gitignore`, repo git (`git init -b main`, user.name/email ตั้งเฉพาะ repo นี้)
- สิ่งที่เปลี่ยน: commit แรก `2461eca` = เอกสาร CHG-001; บันทึก DEC-007..010
- ผลกระทบ: ไม่มีโค้ด
- ทดสอบ: `git log` แสดง commit แรก ✅; ส่วนโค้ด M1-1 ⏳ ยังไม่เริ่ม — หยุดรอ Node.js (ISS-001) ตามความเสี่ยงที่ระบุในแผน
- อนุมัติโดย: User

### CHG-001 | 2026-11-19 | ตั้งโครงสร้างเอกสาร /docs + PRD v1.1
- คำขอ: จัดเอกสารตาม RULES ระดับ L และบันทึกการตัดสินใจรอบแรก
- อ้างอิง: DEC-001, DEC-002, DEC-003, DEC-004, DEC-005, DEC-006, ISS-001
- ไฟล์ที่แก้/ย้าย:
  - ย้าย `RULES.md` → `docs/RULES.md` (ไม่แก้เนื้อหา)
  - ย้าย `PRD/prd.md` → `docs/archive/PRD-v1.0-original.md` (ไม่แก้เนื้อหา), ลบโฟลเดอร์ `PRD/` ที่ว่างแล้ว
- ไฟล์ที่สร้างใหม่: `docs/PRD.md` (v1.1), `docs/DECISIONS.md`, `docs/CHANGELOG.md`, `docs/ISSUES.md`, `docs/HANDOFF.md`
- สิ่งที่เปลี่ยน: PRD เขียนใหม่ตามแม่แบบภาคผนวก A, เพิ่ม MODE-1..6, PAY-8, PRN-9, แก้ CAM-1/CAM-9/PAY-5; Business rules เป็นร่างเสนอ (ยังไม่ล็อก)
- ผลกระทบ: ตำแหน่งไฟล์เอกสารเปลี่ยน; ยังไม่มีโค้ด
- ทดสอบ:
  - checksum SHA-256 ของ RULES.md และ PRD ต้นฉบับ ก่อน/หลังย้ายตรงกัน ✅
  - requirement ID เดิมทุกตัวยังอยู่ใน PRD v1.1 ✅ (ดูผลใน HANDOFF)
  - git commit: ⏳ ทำไม่ได้ (ISS-001)
  - แก้ไข: commit ได้ภายหลังเป็น `2461eca` (CHG-002)
- อนุมัติโดย: User
