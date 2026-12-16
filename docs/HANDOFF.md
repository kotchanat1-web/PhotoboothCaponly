# HANDOFF — อัปเดตล่าสุด 2026-12-12

## สถานะปัจจุบัน
- **M1-1 เสร็จ (CHG-003)** — แอป Electron ใน `app/` เดินครบ flow ทั้งโหมด kiosk และ event ด้วยไดรเวอร์จำลอง (กล้อง/ปริ้นเตอร์/payment/รีเลย์)
- **M1-2 เสร็จ (CHG-005)** — ใช้กรอบจริง 21 แบบจาก `Templates/` (แสดง 19, ซ่อนกรอบเทศกาล 2), ประกอบรูป 600dpi, พิมพ์ผ่าน mock ตามจำนวนใบ
- **M1-3w (CHG-006, CHG-009)** — กล้องแบบ webcam (W1/W2) — W1 ทดสอบกับกล้องโน้ตบุ๊กบน Windows แล้ว ✅; W2 (EOS 70D) ยังไม่ได้ทดสอบ
- **Windows (CHG-008)** — test/typecheck/dev ผ่านบน Windows; installer `npm run dist:win` build ได้ (CHG-009)
- **ถ่ายใหม่ CAM-5 (CHG-009, DEC-017)** — หน้า Review มีปุ่ม "ถ่ายใหม่ (เหลือ N)" / "ใช้รูปนี้" — ทดสอบในแอปแล้ว
- **ไดรเวอร์ digiCamControl (CHG-009, DEC-016)** — ตั้ง shutter/F/ISO/WB จาก config — **ยังไม่ได้ทดสอบกับกล้องจริง** (docs/DIGICAM-SETUP.md)
- **server ตรวจการจ่ายเงิน (CHG-010, DEC-018/019)** — `server/` (Cloudflare Workers + D1) + provider `server` ในตู้ — ทดสอบครบวงจรกับ Omise จำลองแล้ว; **deploy แล้ว (CHG-011) ที่ https://photobooth-payments.photobooth-payments.workers.dev — **Omise test mode เชื่อมแล้ว (CHG-028)** ยังไม่มีบัญชี live**
- **โหมด studio (CHG-012, CHG-013, DEC-020..022)** — ช่างภาพกดคิวที่คอม → รูป DSLR เข้าคิว → ทีมงานเลือกกรอบบน iPad → คิวพิมพ์ (ปริ้นเตอร์ยังจำลอง)
- **เว็บรับรูปของแขก (CHG-014, DEC-023)** — `gallery/` + อัปโหลดจากคอม + ป้าย QR — **ออนไลน์แล้ว (CHG-015)** ที่ https://photobooth-gallery.photobooth-payments.workers.dev, ลบรูปหลัง 30 วัน, รหัสอัปโหลดอยู่ใน local.json ของเครื่องนี้ (docs/GALLERY-SETUP.md) — docs/STUDIO-SETUP.md; **User ให้ทำโหมดนี้ก่อนเรื่องอื่น**
- **คุมกล้องในโปรแกรม (CHG-017, DEC-024)** — เปิด/สั่ง digiCamControl เบื้องหลัง ใช้ได้ทั้ง Canon และ Nikon; **ยังไม่ได้ลองกับกล้องจริง**
- **ตัวติดตั้งไฟล์เดียว (CHG-018, DEC-025)** — docs/INSTALLER.md; ชุดพร้อมใช้อยู่ที่ `D:\AI Project\Photobooth-Installer\` (มี `local.json` ที่มีรหัส ห้ามแจก); **ยังไม่ได้ลองบนเครื่องใหม่จริง**
- **ตู้ดูแลกล้องเอง + แจ้งเตือน LINE (CHG-019, DEC-026)** — โค้ดเสร็จ; **ยังไม่ได้ deploy server และตั้ง LINE** (docs/ALERTS-SETUP.md)
- **ตัวคุมกล้องของเราเอง (CHG-021, DEC-027)** — แทน digiCamControl ได้ทั้งสองโหมด เปิดใช้ด้วย `studio.camera` / `camera.driver` = `"builtin"` (docs/CAMERA-BUILTIN.md); **ยังไม่ได้ลองกับกล้องจริง ค่าเริ่มต้นยังเป็น digiCamControl**
- **พิมพ์ผ่าน Windows (CHG-022, DEC-028)** — เลือกปริ้นเตอร์ในหน้าตั้งค่าของโหมด studio (docs/PRINTER-SETUP.md); ลองกับ Print to PDF แล้ว **ยังไม่ได้ลองเครื่องจริง**
- **คุมไฟ (CHG-023, DEC-029)** — ปุ่ม เปิด/ปิด/รีเซ็ต ในหน้าตั้งค่า (docs/POWER-SETUP.md); ค่าเริ่มต้นเป็นโหมดจำลอง **User ยังไม่ได้เลือกสวิตช์**
- **แต่งรูป (CHG-024, DEC-030)** — ฟิลเตอร์ 14 แบบ + `.cube`, หน้าเนียน, ลบสิว (docs/EDITING.md) **ยังไม่ได้ลองกับสิวจริงจากกล้องจริง**
- **หน้า "งาน" (CHG-025, DEC-031)** — สร้าง/สลับ/เปลี่ยนชื่องานในโปรแกรม ไม่ต้องแก้ local.json; งานที่เปิดอยู่เก็บใน `events/current.json`; ตอน `npm run dev` เปลี่ยนงานแล้วต้องเปิดโปรแกรมเอง
- **รูปเดี่ยวบนเว็บแต่งเหมือนรูปที่พิมพ์ + หน้าเนียน 0–100% (CHG-026, DEC-032)** — งานเก่าที่พิมพ์แบบแต่งรูปไว้ เมื่อเปิดงานนั้นอีกครั้งจะอัปโหลดรูปเดี่ยวแบบแต่งแทนของเดิม
- **ลบสิวแบบใหม่ + ลดรอยแดง + "ลบไฝด้วย" (CHG-027, DEC-033)** — ไฝไม่ถูกลบถ้าไม่เลือก; รูปหน้าจริงของ User ใช้ทดสอบในเครื่องเท่านั้น ห้าม commit
- **QR รับรูปเฉพาะรอบของตู้ + รายงานยอดขาย `/admin` (CHG-029, DEC-034)** — deploy แล้ว (migration 0002/0003 remote, server, เว็บรับรูป) User ตั้ง `ADMIN_PASSWORD` แล้ว
- **วิดีโอในกรอบ + ภาพเคลื่อนไหวสั้นของตู้ (CHG-030, DEC-035)** — ใช้ ffmpeg (เครื่องนี้ติดตั้งด้วย winget อยู่ใน PATH); เว็บรับรูปที่รับ .mp4 deploy แล้ว (2026-12-05); **ตัวติดตั้งยังไม่มี ffmpeg** — ถ้าจะแนบ: วาง `ffmpeg.exe` ที่ `app/vendor/ffmpeg/` + เพิ่มใน `extraResources` + ใส่สัญญาอนุญาตใน THIRD-PARTY (build "full" ของ winget เป็น GPL)
- **งาน Event แบบใหม่ (CHG-031, DEC-036)** — ตั้ง `"mode": "event"`: notebook เลือกกรอบ ถ่าย พิมพ์ทันที, จอแขกบนจอที่สอง (HDMI) เปิดเอง, QR เดียวบนป้าย (ปุ่ม "ป้าย QR" บันทึกที่ `รูปภาพ\Photobooth\`), หน้าเว็บของงานอยู่ใน `%APPDATA%\photobooth\event-page.json`; **เว็บรับรูปเวอร์ชัน `#all` ยังไม่ deploy**; จอแขกเลือกตามขนาดได้ `event.guestScreen` และให้แขกแตะเองได้ `event.guestTouch` (CHG-060, เครื่องนี้ = จอ 1024x600 แตะได้); ยังไม่ได้ลองปริ้นเตอร์จริง
- **Event ให้แค่รูป (CHG-032, DEC-037)** — วิดีโอ/GIF เฉพาะโหมดตู้
- **Nikon ในโหมด Event (CHG-033, DEC-038)** — ทดสอบกับ D7100 จริงครบรอบแล้ว (ปริ้นเตอร์ยังจำลอง); กล้องต้องมีการ์ด; ถ้า digiCamControl ตอบ OK แต่ไม่ถ่าย ให้ปิด-เปิด digiCamControl ใหม่
- **ตัวคุมกล้องของเรากับ Nikon (CHG-034)** — D7100 ถ่ายครบรอบโหมด Event ได้โดยไม่ต้องมี digiCamControl; เครื่องนี้ใช้ `builtin` อยู่; ยังไม่ได้ทดสอบดึงสาย/กล้องหลับ/ถ่ายยาว
- **ปรับค่ากล้องจากโปรแกรม + ไลฟ์วิวสว่างเท่ารูปจริง (CHG-035, DEC-039/040)** — แถบ Shutter/F/ISO/WB บนหน้าคนคุม; Shutter/F ต้องหมุนกล้องเป็น M
- **โฟกัสที่หน้าก่อนถ่าย (CHG-036, DEC-041)** — เฉพาะตัวคุมกล้องของเรา (`builtin`); `PhotoboothCamera.exe` ต้อง build ใหม่ด้วย `node scripts/build-camera.mjs`
- **ไลฟ์วิวตามค่ากล้อง + ถ่ายทดสอบแสง (CHG-038, DEC-042)** — ไลฟ์วิว D7100 ไม่แสดงค่าแสงจริง (กล้องปรับเอง) → ขยับไฟแล้วกด "ถ่ายทดสอบแสง"
- **ตรวจค่าที่ถ่ายจริง + ไลฟ์วิวจำลองรูปจริง + ปรับแสงอัตโนมัติ (CHG-039, DEC-043)** — D7100 **ไม่รับ ISO จากโปรแกรม** (รูปเป็น ISO ของตัวกล้องเสมอ) → ตั้ง ISO ที่ตัวกล้อง; F ตั้งได้แล้ว (หยุดไลฟ์วิวก่อนตั้ง); `PhotoboothCamera.exe` เปลี่ยน → ต้อง build ตัวติดตั้งใหม่
- **ภาพจำลองแสง (CHG-040, DEC-044)** — ไลฟ์วิวเหมือนรูปทดสอบล่าสุด; เปลี่ยนค่ากล้องบนหน้าคนคุม → ถ่ายทดสอบเอง 1 รูป; ขยับไฟ/ตั้งค่าที่ตัวกล้อง → กด "ถ่ายทดสอบแสง" เอง; ปิดได้ที่สวิตช์ "ภาพจำลองแสง"
- **คูปองรหัสฟรี (CHG-041, DEC-045)** — ตั้งรหัสใน `local.json` → `"coupons": { "<รหัส>": { "qty": 1 } }`; ห้ามใส่รหัสใน `default.json` (repo public); ยังใช้ได้ไม่จำกัดครั้ง; เครื่องนี้ตอนนี้ = โหมดตู้ + D7100 + รหัสคูปองที่ User ให้ (ค่า Event เดิมสำรองที่ `%APPDATA%\photobooth-backup\local.event-builtin.json`)
- **เลือกโหมดตอนเปิดโปรแกรม + แต่งรูปทั้งงาน Event (CHG-042, DEC-046)** — เปิดโปรแกรม (`start-photobooth.cmd` หรือตัวติดตั้ง) จะถามโหมดก่อน; `mode` ใน local.json ไม่ใช้แล้ว; รันแบบ dev ให้ข้ามการถามด้วย `npx electron-vite dev -- --mode=event`; ตัวติดตั้งต้อง build ใหม่
- **หลังบ้าน (CHG-043, DEC-047)** — `/admin` บน server: สถานะเครื่อง, ประวัติปัญหา, ตั้งแจ้งเตือน LINE รายเครื่อง, รายงานเงินแบบระบบเดิม; deploy แล้ว 2026-12-08; ตู้ต้องอัปเป็น 0.17.0 ถึงจะเห็น CPU/Memory/ดิสก์
- **จำค่ากล้องครั้งก่อน (CHG-044, DEC-048)** — ไฟล์ `%APPDATA%\photobooth\camera-settings.json`; เปิดโปรแกรมแล้วตั้งกลับเอง; ตัวอย่างแต่งรูปซูมที่หน้า
- **ไลฟ์วิวจอแขกขาว/บล็อกสี (CHG-045, DEC-049)** — D7100 ไลฟ์วิวใช้ ISO ของโปรแกรม แต่รูปใช้ ISO ตัวกล้อง → โปรแกรมตั้ง ISO ให้ตรงรูปเอง
- **กรอบเล็ง + ไม่ถ่ายทดสอบเอง (CHG-046, DEC-050/051)** — ไลฟ์วิวมืดส่วนที่จะถูกตัดตอนลงกรอบ; เปลี่ยนค่ากล้องแล้วปุ่ม "ถ่ายทดสอบแสง" เป็นสีเหลืองให้กดเอง; ปิดไฟช่วยโฟกัสจากโปรแกรม **พักไว้ (2026-12-09)**: D7100 น่าจะเป็น 0xD163 (libgphoto2 `PTP_DPC_NIKON_AFAssist`, UINT8 0–1) — a7 = OFF อ่านได้ 1; เขียน 1 กล้องตอบ OK (0x2001), เขียน 0 ตอบ Access Denied (0x200F); ยังต้องยืนยันว่า 1 = OFF (ตั้ง a7 = ON → อ่านต้องได้ 0 → เขียน 1 → เมนูต้องขึ้น OFF) แล้วค่อยสั่งตอนต่อกล้อง; คำสั่ง `prop` หยุดไลฟ์วิวก่อนเขียนและส่งคำตอบกล้อง (`written`); `PhotoboothCamera.exe` เปลี่ยน → ตัวติดตั้งต้อง build ใหม่
- **รับเงินผ่าน Ksher (CHG-047, DEC-052)** — โค้ดใน server พร้อม ยังไม่ deploy; **User เลือกใช้ Omise ต่อไปก่อน (2026-12-08)**; ใส่ secret `KSHER_APPID` แล้ว แต่ยังไม่มี private key — ได้ key ต้องกด Reset ที่ merchant.ksher.net ซึ่งทำให้ key เดิมที่ตู้เก่า (ระบบเดิม) อาจใช้อยู่หยุดทำงานทันที → ขอเลขร้านใหม่จาก Ksher หรือรอวันย้ายทุกตู้; ขั้นตอนใน docs/SERVER-SETUP.md หัวข้อ ค.
- **กันหน้าขาวเกิน (CHG-048, DEC-053)** — ลดไฮไลต์เองเฉพาะรูปที่หน้าสว่างจนขาว; ปิดได้ `edit.highlights: false`
- **รีเลย์ไฟถ่ายรูป/ปริ้นเตอร์/กล้อง (CHG-049, DEC-054)** — ค่าเริ่มต้นปิดทุกข้อ ตั้งใน local.json ตาม docs/POWER-SETUP.md; ยังไม่มีบอร์ดจริง (User จะซื้อ ให้ AI ตรวจรุ่นก่อน); ยังเหลือ: ตัวสั่งบอร์ดรุ่นที่ซื้อ, ปุ่ม/สถานะในหลังบ้าน, ทดสอบ D7100 ต่อใหม่หลังตัดไฟ; ยังไม่ได้ถามยืนยันจังหวะปิดไฟ (ตอนนี้ = ยืนยันรูปสุดท้าย)
- **หน้าตู้ภาพของร้าน + คลิกขวา (CHG-050, DEC-055)** — docs/KIOSK-LOOK.md; ภาพ Capunli ใส่ไว้ในเครื่องพัฒนานี้แล้ว (`%APPDATA%\photobooth\graphics`) ไม่อยู่ใน repo; ยังไม่ได้ลองเมนูคลิกขวาจริงบนตู้; ไม่ใช้ PIN (User ยืนยัน "เหมือนเดิม")
- **โหมดหนังสือพิมพ์ A3 (CHG-061, DEC-058, 0.24.0)** — ปุ่มที่สี่ในหน้าเลือกโหมด; จ่ายแบบตู้ 130/แผ่น (`newspaper.prices`), เลือกหน้าบนไลฟ์วิว, ถ่าย 1–3 รูปบนหน้าที่เลือก (CHG-062, จอแนวตั้ง 24 นิ้ว), หน้าจอธีมหนังสือพิมพ์ หัวหนังสือ = `boothName` (CHG-066), จัดจอแนวตั้ง 9:16 เสมอ (CHG-067), วิดีโอหน้าหนังสือพิมพ์ + รูปเคลื่อนไหว 5 วินาที (CHG-069), พิมพ์ A3 ทันที หน้ากระดาษเลื่อนลงจากจอ; แบบหน้า JSON ใน `app/newspapers/` + `%APPDATA%\photobooth\newspapers` (docs/NEWSPAPER-SETUP.md); **ยังไม่ได้ลองกับ Epson L15150 และ D7100 จริง** — User ต้องตั้งแถว "หนังสือพิมพ์ A3" ในแท็บปริ้นเตอร์ แล้วพิมพ์ทดสอบ; `PhotoboothPrint.exe` เปลี่ยน → ตัวติดตั้งต้อง build ใหม่ (`npm run dist:win`)
- PRD v1.44, DEC-001..063
- Business rules (PRD หัวข้อ 4) ยังเป็นร่างเสนอ BR-01..07 — ยังไม่ล็อก 🔒 (โค้ดทำตามร่างไว้แล้ว: BR-01, BR-02, BR-05, BR-06)
- เครื่องพัฒนา Windows ตอนนี้ (2026-12-04): `local.json` = โหมด `studio` งาน `demo`, โฟลเดอร์กล้อง `D:/EventPhotos/demo-camera`, รูปตัวอย่าง `D:/EventPhotos/demo-samples`; กลับโหมดตู้ = ลบ `"mode"`; เปิดโปรแกรมด้วย `start-photobooth.cmd`

## Repo
- GitHub (**public**): https://github.com/kotchanat1-web/PhotoboothCaponly — branch `main`
- ไม่อยู่ใน git: `app/config/local.json` (ค่าเฉพาะเครื่อง/secret), `EDSDK/`, `node_modules` — ห้าม commit secret เพราะ repo เป็น public

## วิธีรันบน Windows (เครื่องใหม่)
```
git clone https://github.com/kotchanat1-web/PhotoboothCaponly.git
cd PhotoboothCaponly\app
npm install
node node_modules/electron/install.js   # ISS-002
npm run build:camera                    # ต้องมี digiCamControl 2.1.7 ในเครื่องพัฒนา (CHG-021)
npm run build:print                     # ตัวสั่งพิมพ์ (CHG-022)
npm run build:face                      # ตัวหาใบหน้า (CHG-024)
npm test                                # 284/284 (CHG-031, ต้องมี ffmpeg ใน PATH ไม่งั้นข้าม 3 ข้อ); server 35/35; gallery 8/8
npm run dev
```
- ต้องติดตั้ง Node.js LTS (x64) และ Git for Windows ก่อน (เครื่องนี้: Node v22.23.2, npm 12.0.2)
- ข้อมูล session/log บน Windows: `%APPDATA%\photobooth\sessions\`, `%APPDATA%\photobooth\logs\`, ปริ้นเตอร์จำลอง `%APPDATA%\photobooth\mock-printer\`
- ตั้งกล้อง Canon 70D: docs/WEBCAM-SETUP.md

## วิธีรัน (บน Mac)
```
cd app
npm install
node node_modules/electron/install.js   # ISS-002
npm test            # unit test
npm run typecheck
npm run dev         # เปิดแอป
```
- เปลี่ยนโหมด/ค่าเฉพาะเครื่อง: สร้าง `app/config/local.json` (ไม่ขึ้น git) เช่น `{ "mode": "event" }` หรือ `{ "camera": { "driver": "webcam" } }`
- หน้า QR จ่ายเงินมีปุ่ม "DEV: จำลองว่าจ่ายแล้ว" (แสดงเฉพาะ payment provider = mock) หรือตั้ง `payment.mock.autoPaySec`
- ข้อมูล session อยู่ที่ `~/Library/Application Support/photobooth/sessions/<sessionId>/` (session.json + captures/NN.jpg + `<sessionId>-print4x6.jpg|print2x6.jpg`), log อยู่ที่ `.../photobooth/logs/`
- ปริ้นเตอร์จำลองคัดลอกไฟล์ตามจำนวนใบไปที่ `.../photobooth/mock-printer/`

## ทำเสร็จรอบล่าสุด
- CHG-069: หนังสือพิมพ์ วิดีโอหน้าหนังสือพิมพ์ + รูปเคลื่อนไหว จาก 5 วินาทีก่อนถ่าย — 0.24.7
- CHG-068: หนังสือพิมพ์ ช่องรูปขึ้น "กำลังล้างรูป…" แทนภาพสดเบลอที่ค้างระหว่างรอรูปจากกล้อง — 0.24.6
- CHG-067: หนังสือพิมพ์จัดจอแนวตั้งเสมอ + ช่องติ๊กเต็มจอ/อยู่ข้างหน้าเสมอในหน้าตั้งค่า — 0.24.5
- CHG-066: หนังสือพิมพ์ หน้าจอธีมหนังสือพิมพ์ หัวหนังสือเป็นชื่อร้าน — 0.24.4
- CHG-071: การวางกล้อง (แนวตั้ง) ในหน้าตั้งค่า + ปริ้นเตอร์ตั้ง 4×6 / 2×6 ตัดครึ่ง เองจากโปรแกรม — 0.24.9
- CHG-070: Canon EOS 550D ใช้ได้ครบเท่า Nikon (ชื่อรุ่น, Event เก็บการ์ด+ส่งเข้าเครื่อง) — 0.24.8; DS-RX1 ลงไดรเวอร์ DNP 1.1.1.0 พิมพ์หน้าทดสอบ 4×6 ได้
- CHG-065: Canon ต่อใหม่เองเมื่อเปิดไม่สำเร็จ + ถ่ายได้แม้ตั้ง RAW+JPEG — 0.24.3 (ยังไม่ได้ลองกับ 550D จริง)
- CHG-064: กรอบเล็งไม่ทับรูปที่เพิ่งถ่าย/ตัวเลขนับถอยหลัง
- CHG-063: ตัวติดตั้งไม่แนบ digiCamControl, studio ใช้ตัวคุมกล้องของเรา — 0.24.2 (Canon ยังไม่ได้ลองจริง)
- CHG-062: หนังสือพิมพ์ ถ่าย/ดูรูปบนหน้าที่เลือก + จอแนวตั้ง 24 นิ้ว — 0.24.1
- CHG-061: โหมดหนังสือพิมพ์ A3 (Epson L15150) — 0.24.0, ทดสอบด้วยกล้อง/ปริ้นเตอร์จำลอง + Print to PDF
- CHG-032: โหมด Event ให้แค่รูป ไม่มีวิดีโอ/GIF
- CHG-031: งาน Event แบบใหม่ notebook คุม จอแขก พิมพ์ทันที QR เดียวข้างตู้ (เว็บรับรูปยังไม่ deploy)
- CHG-030: วิดีโอในกรอบ + ภาพเคลื่อนไหวสั้นของตู้ จากไลฟ์วิวช่วงนับถอยหลัง (เว็บรับรูป deploy แล้ว)
- CHG-029: QR รับรูปเฉพาะรอบของตู้, รายงานยอดขายรายเดือนหักค่าธรรมเนียมจริง (deploy แล้ว)
- CHG-028: Omise test mode ครบวงจร (webhook จริงผ่าน); เครื่องพัฒนาตอนนี้เป็นโหมดตู้ + ปริ้นเตอร์จำลอง
- CHG-027: ลบสิวแบบใหม่ ลดรอยแดง ปุ่มลบไฝ
- CHG-026: รูปเดี่ยวบนเว็บแต่งแล้ว, หน้าเนียนเป็นเปอร์เซ็นต์
- CHG-025: หน้า "งาน" สร้าง สลับ เปลี่ยนชื่องาน
- CHG-024: ฟิลเตอร์ หน้าเนียน ลบสิว ทั้ง Event และตู้
- CHG-023: ระบบคุมไฟผ่านสวิตช์เครือข่ายหรือบอร์ดรีเลย์
- CHG-022: พิมพ์ออกเครื่องปริ้นท์จริงผ่านไดรเวอร์ Windows + หน้าเลือกปริ้นเตอร์ + พิมพ์ทดสอบ
- CHG-021: ตัวคุมกล้องในโปรแกรมเราเอง ทดสอบด้วยกล้องจำลองทั้งโหมด Event และตู้
- CHG-020: ลองโหมดตู้กับ digiCamControl จริง (ไม่มีกล้อง) ผ่าน หลังแก้ ISS-009
- CHG-019: ตู้เปิด/รีสตาร์ต digiCamControl เอง, ตรวจกล้องก่อน QR, กู้กล้องกลางรอบ, รายงาน server ทุกนาที
- CHG-018: ตัวติดตั้งไฟล์เดียว รวม digiCamControl และกรอบ; ปิด ISS-005, ISS-006
- CHG-017: คุม digiCamControl จาก Photobooth, รูปเข้าคิวตามเวลากดชัตเตอร์, ลบรูปได้
- CHG-015: deploy เว็บรับรูป + ทดสอบกับเว็บจริง
- CHG-014: เว็บรับรูปด้วยเลขคิว — app 176/176, gallery 6/6, ครบวงจรกับ R2 จำลอง
- CHG-013: กดคิวก่อนถ่าย + หน้าเลือกกรอบบน iPad ผ่าน Wi-Fi (PIN) — test 166/166, ลองครบวงจรในเบราว์เซอร์ขนาด iPad
- CHG-012: โหมด studio รอบ 1 — test 151/151, ทดสอบ 200 รูป / 160+ งานในแอปจริง, กู้คิวหลังปิดกลางคันได้
- CHG-011: deploy server ขึ้น Cloudflare (D1 APAC, cron), ลงทะเบียนตู้ `dev-laptop` — health แจ้งขาด Omise key/webhook secret ตามคาด
- CHG-010: server ตรวจการจ่ายเงิน — server test 25/25, ตู้ 128/128, ครบวงจรบนเครื่อง (webhook 0.45 วินาที, webhook หาย 1.3 วินาที, จ่ายหลังยกเลิก → รอชดเชย, server ล่ม → ไม่ให้จ่าย)
- CHG-009: ถ่ายใหม่ (CAM-5), ไดรเวอร์ `digicam` ตั้ง shutter/F/ISO (CAM-1), แก้ ISS-007 (webcam หลุดแล้วถ่ายไม่ได้), ทดสอบ installer — test 114/114; พบ ISS-005 (installer ต้องตั้ง templatesDir), ISS-006 (local.json ผิดรูปแบบ → dialog error) — ยังเปิดอยู่
- CHG-008: ตั้งเครื่อง Windows — ISS-002 เกิดซ้ำ (แก้แบบเดิม), แก้ test ที่เขียน path `/` ตายตัว (ISS-004) → 98/98, รันแอปครบ flow kiosk ได้ไฟล์พิมพ์ 2400×3600
- CHG-007: push ขึ้น GitHub (public) เพื่อย้ายไปทำต่อบน Windows
- CHG-006: webcam W1/W2 — เลือกกล้องตามชื่อ, หมุนตามการติดตั้ง, log ความละเอียด, เตือนเมื่อความละเอียดไม่พอ — test 98/98; คู่มือ docs/WEBCAM-SETUP.md
- ค้นข้อมูล SDK: Canon EDSDK ต้องเป็นนิติบุคคล + อีเมลบริษัท (สมัครไม่ผ่านเพราะใช้ Gmail); wrapper บน GitHub ทุกตัวต้องใช้ EDSDK.dll จาก Canon
- CHG-005 (M1-2): templates.ts, compose.ts, state Compose → Print, หน้าเลือกกรอบใช้ preview.png — test 84/84, เทียบตำแหน่งช่องกับ preview.png ผ่านทุกกรอบ, รันจริงทั้ง 2 โหมด
- CHG-004: แก้ ISS-003 (log ชื่อ event ถูกเขียนทับ + ไม่ log ACTIVITY) — test 39/39
- User รัน `npm run dev` เองบน Mac แล้ว ครบ flow kiosk 4 ช็อต ✅
- CHG-003: โครงแอป, state machine, mock drivers, UI ทุกหน้า, unit test 37 ข้อ, รันจริงบน Mac ทั้ง 2 โหมด
- ISS-001 ปิดแล้ว, ISS-002 (Electron binary ไม่ถูกดาวน์โหลด) แก้แล้วแบบ manual

## พฤติกรรมที่ AI เลือกเองใน M1-1 — รอ User ยืนยัน
1. QR หมดอายุ → ยกเลิก charge → กลับหน้าแรก (PRD PAY-3 เขียนว่า "หมดอายุ/ยกเลิก → ถามยืนยัน" ไม่ชัดว่ากรณีหมดอายุต้องถามไหม หรือให้สร้าง QR ใหม่)
2. โหมด kiosk หลังจ่ายเงินแล้ว: หมดเวลาหน้าเลือกกรอบ → เลือกกรอบที่ไฮไลต์ให้อัตโนมัติ และเริ่มถ่ายเอง (ตาม BR-02 ร่าง) — ไม่กลับหน้าแรก
3. โหมด event: หมดเวลาหน้าเลือกกรอบ → กลับหน้าแรก
4. ถ่ายไม่สำเร็จ → นับถอยหลังใหม่ 1 ครั้ง (`capture.retries`) → ยังพลาด → หน้า Error "ติดต่อเจ้าหน้าที่" + บันทึกใน session.json ว่า paid
5. ปุ่มคูปองกดได้เมื่อตั้งรหัสใน local.json (CHG-041, DEC-045) — ส่วนที่เหลือของ PAY-4 (จำกัดครั้ง/วันหมดอายุ/ตรวจกับ server) ยังไม่ทำ
6. QR จ่ายเงิน / QR ดาวน์โหลด เป็นกล่องจำลอง — QR จริงต้องเพิ่ม library สร้าง QR (เสนอใน M2/M3)

## งานค้าง (เรียงตามความสำคัญ)
- **CHG-019**: deploy server (migration 0002 ก่อน), User ตั้ง LINE
- **CHG-021**: ทดสอบ `builtin` กับกล้องจริงตามรายการใน docs/CAMERA-BUILTIN.md → ผ่านแล้วเปลี่ยนค่าเริ่มต้น และเอา digiCamControl ออกจากตัวติดตั้ง (ปิด ISS-010 ไปด้วย)
- หน้าเว็บดูสถานะทุกตู้ (ADM dashboard, M4) — ข้อมูลอยู่ใน D1 `booth_status` แล้ว
- **ต่อกล้องจริง (Canon/Nikon)**: ดู log `camera.state` ready, `camera.setting_fixed`, แล้วกดชัตเตอร์ที่ตัวกล้อง → `studio.photo_added`; ถ่ายรัว 5 รูปแล้วกดคิวถัดไปทันที → ต้องอยู่คิวเดิมครบ
- **ลองกับ iPad จริง**: ต่อ Wi-Fi วงเดียวกับคอม เปิดที่อยู่ในหน้าตั้งค่า (ถ้าเปิดไม่ได้ ตรวจ Windows Firewall ของ Photobooth/Electron พอร์ต 8088)
- **studio รอบ 2**: ไดรเวอร์พิมพ์ DNP DS-RX1 ผ่าน driver Windows (4×6, 2×6 ตัดครึ่ง — ต้องลองกับเครื่องจริง; เครื่องพัฒนาปิด Print Spooler อยู่), สถานะกระดาษ, timeout ถ้าปริ้นเตอร์ค้าง
- **User ลองเว็บรับรูปด้วยมือถือจริง**: สแกน (กล้องมือถือและ LINE) → คิว 1 ของงาน `phone-test` → บันทึกรูปบน iPhone และ Android; ลองเสร็จแล้วลบคิวนี้ออกจากเว็บ (หน้า "งาน" → เปิด `phone-test`) หรือปล่อยให้หมดอายุ 30 วัน
- ISS-008 เฝ้าดู
00. ✅ test mode เสร็จ (CHG-028) — เหลือ: ขอเปิดบัญชี live + PromptPay live แล้วเปลี่ยนเป็น live key/webhook (SERVER-SETUP ข้อ ข.10) — เดิม: **User สมัคร Omise (ขอเปิด PromptPay)** → ตั้ง webhook `https://photobooth-payments.photobooth-payments.workers.dev/webhooks/omise` → `npx wrangler secret put OMISE_SECRET_KEY` และ `OMISE_WEBHOOK_SECRET` (User พิมพ์เอง) → เปลี่ยน `payment.provider` เป็น `"server"` ใน local.json (Cloudflare ทำเสร็จแล้ว — CHG-011) — จากนั้นทดสอบด้วย Omise test mode ("Mark as Successful") และตรวจ: รูป QR จาก `download_uri` ใช้ได้จริง, ลายเซ็น webhook จริงผ่าน
0. **ทดสอบ digiCamControl กับกล้องจริง** ตาม docs/DIGICAM-SETUP.md — ส่ง log `camera.ready` (มี `exposure`) และผลการถ่าย; ตรวจว่า live view ขึ้นไหม และรูปแบบค่าที่ `?slc=list` ส่งกลับ
1. ทดสอบ W2 (EOS 70D + EOS Webcam Utility) ตาม docs/WEBCAM-SETUP.md
2. ลองตัวติดตั้งบนเครื่องที่ไม่เคยมี digiCamControl (docs/INSTALLER.md)
3. User ยืนยันพฤติกรรม 1–6 (ด้านล่าง)
4. หน้าแอดมินในตู้ (ADM-1) — ปรับ shutter/F/ISO, ทดสอบกล้อง ฯลฯ โดยไม่ต้องแก้ local.json
5. M1-4: DNP DS-RX1 + รีเลย์ serial — รวม print_2_per_page (PRN-3) และ PrintToSecondaryPrinter (PRN-7)
6. รัน test ซ้ำบน Mac
7. User พิจารณาล็อก BR-01..07, ตอบรายละเอียดโหมด Event (PRD หัวข้อ 9 ข้อ 8)

## เรื่องที่รอ User ตัดสินใจ
- คูปอง (PAY-4) จะตรวจบน server เดียวกันไหม
- พฤติกรรม 1–6 ข้างบน
- ค่า retake (DEC-017: 1 ครั้ง/ช็อต, Review 8 วินาที) — ปรับได้ใน config ถ้าต้องการค่าอื่น
- BR-01..07, โหมด Event, PRD หัวข้อ 9 ข้อ 3–7, กล้อง Sony (out of scope?)

## สิ่งที่ AI รอบหน้าต้องรู้
- RULES อยู่ที่ `docs/RULES.md` (User แก้เท่านั้น); ต้นฉบับ As-Is อยู่ที่ `docs/archive/PRD-v1.0-original.md` (ห้ามแก้)
- โครงโค้ด: state machine อยู่ที่ `app/src/main/machine.ts` — ทุกงาน async ตรวจ `epoch` เพื่อกันผลที่มาช้าหลังเปลี่ยน state; ไดรเวอร์ใหม่ต้อง implement interface ใน `app/src/main/drivers/*/index.ts`
- กรอบ: `app/src/main/templates.ts` (อ่าน XML), `app/src/main/compose.ts` (ประกอบรูป); test `app/tests/compose.test.ts` เทียบกับ preview.png ของระบบเดิม — ถ้าแก้ compose ต้องผ่าน test นี้
- กล้อง mock/webcam ได้ภาพจาก live view ในหน้า UI ผ่าน RPC `camera:grab` (`app/src/main/rpc.ts`) — ไดรเวอร์ DSLR จริงจะได้ภาพจากกล้องโดยตรง
- ทดสอบ UI อัตโนมัติ: ใช้ `NODE_OPTIONS=--require <hook>` + รันไบนารี `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .` (hook ต้อง `require('electron')` ใน `setImmediate`) — สคริปต์ที่ใช้รอบนี้ไม่ได้เก็บใน repo
- Node v26.13.1, npm 11.20.0, Electron 45.4.1, TypeScript 7.0.2, Vite 8, Vitest 5
- ข้อมูลเรื่อง Omise ใน DEC-006 ยังไม่ได้ตรวจกับเอกสารจริง; SDK กล้องตรวจแล้ว (ดู DEC-015, PRD หัวข้อ 9 ข้อ 9)
- โฟลเดอร์ `EDSDK/` (ไฟล์ .pas Delphi ลิขสิทธิ์ Canon ที่ User ได้มา ไม่มี DLL) อยู่ใน repo แต่ **ยังไม่ commit** — แนะนำไม่ใส่ git, รอ User ตัดสินใจ
- เขียน path ไฟล์ด้วย `node:path` เสมอ ห้าม `/` ตายตัว (ISS-004) — ตอนนี้พัฒนาบนทั้ง Mac และ Windows
- server: `server/` แยก package (vitest 5 + `@cloudflare/vitest-plugin`); `npm test` ใน server/ รันใน Workers runtime จำลอง; ทดสอบครบวงจรบนเครื่อง: `scripts/mock-omise.mjs` + `wrangler dev` (ขั้นตอนใน docs/SERVER-SETUP.md ข้อ ก.); `server/.dev.vars` และ D1 local (`server/.wrangler/`) อยู่บนเครื่องนี้ ไม่ขึ้น git — ตู้ทดสอบ `local1` ลงทะเบียนใน D1 local แล้ว (key ไม่ได้เก็บไว้ — ถ้าจะใช้อีก ให้ `add-booth` ใหม่)
- studio กล้อง: `app/src/main/studio/tether.ts`; ทดสอบกับ digiCamControl จริงโดยไม่เปิดหน้าต่าง: bundle ด้วย `npx rolldown src/main/studio/tether.ts --platform node` แล้วสร้าง `new Tether({...})` ใน Node
- studio iPad: `app/src/main/studio/remote.ts` เปิดหน้าเดียวกับ renderer (`main.tsx`: ไม่มี `window.booth` = iPad → `FrameApp`); หน้าเว็บเป็น http จึงใช้ `crypto.randomUUID` ไม่ได้
- studio: `app/src/main/studio/studio.ts` (3 ลูปแยกกัน: ดึงรูป / ประกอบ / พิมพ์; state.json เขียนแบบ atomic), UI `app/src/renderer/src/studio/`; ถ่ายภาพหน้าจอผ่าน CDP ตอนหน้าต่างถูกบังจะได้รูปดำ (lazy image ไม่วาด) → เปิดด้วย `--disable-features=CalculateNativeWinOcclusion`
- กล้อง digicam: `app/src/main/drivers/camera/digicam.ts` — คุยกับ digiCamControl web server (port 5513, `?slc=...`); API ตรวจจากซอร์สโค้ด master ไม่ใช่ tag 2.1.7; live view ผ่าน `booth://liveview/frame.jpg`
- ทดสอบ UI อัตโนมัติบน Windows: `npx electron-vite dev --remoteDebuggingPort 9223` แล้วสั่ง `window.booth.send(...)` ผ่าน Chrome DevTools Protocol (สคริปต์ไม่ได้เก็บใน repo); ใน dev เรียกฟังก์ชันใน renderer ได้ด้วย `import('/src/liveview.tsx')`
- กล้อง webcam: stream เปิดตอน CheckDevices (RPC `camera:probe`) และปิดเมื่อ Idle (`closeWebcam` ใน App.tsx)
