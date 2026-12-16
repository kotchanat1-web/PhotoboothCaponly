# ตัวคุมกล้องของเราเอง (DEC-027)

`PhotoboothCamera.exe` เป็นโปรแกรมเล็กที่ Photobooth เปิดเองเบื้องหลัง ไม่มีหน้าต่าง ไม่เปิดพอร์ตเครือข่าย และปิดตาม Photobooth
ใช้แทน digiCamControl ได้ทั้งโหมด studio (Event) และตู้ kiosk — **ไม่ต้องติดตั้งหรือเปิด digiCamControl**

> ✅ 2026-12-12 (CHG-063, DEC-060): ตัวติดตั้งไม่แนบ digiCamControl แล้ว และ studio ใช้ `builtin` เป็นค่าเริ่มต้น — ส่วนของ Canon/Nikon ในไลบรารีกล้องไม่ต้องใช้ไฟล์ใดนอก `resources\camera` (ตรวจทุกเมธอด); ไฟล์ที่ขาดใช้เฉพาะ webcam / Sony Wi-Fi / GoPro / Yi / Panono ที่เราไม่ได้เปิด
> ✅ 2026-12-16 (CHG-070): Canon EOS 550D กับกล้องจริง — ภาพสด, ตั้งค่ากล้อง 4 อย่าง, โฟกัสตรงจุด, ถ่าย (ตู้และ Event) ใช้ได้; log "Error initialize EOS camera object … 1032" ไม่เป็นปัญหา (แค่ค่าชดเชยแฟลช)
> เดิม: เครื่องร้านใช้ EOS 550D (EDSDK 13.18 รองรับ); CHG-065 แก้ให้ต่อใหม่เองเมื่อเปิดไม่สำเร็จ และถ่ายได้แม้ตั้ง RAW+JPEG
>   ตั้ง 550D: แป้นหมุนที่ M/Av/Tv/P (ไม่ใช่ Auto/วิดีโอ), คุณภาพรูป JPEG, ปิด Auto power off, ใส่การ์ด, เมนู Live View shoot = Enable, ปิด EOS Utility
> ✅ 2026-12-08 (CHG-034): Nikon D7100 โหมด Event (`camera.driver: "builtin"`) — ต่อกล้องได้, ภาพสดขยับ, ถ่ายครบรอบ 2 รูป (~2 วินาที/รูป, ไฟล์ ~6 MB) → พิมพ์ (จำลอง) → ขึ้นเว็บ, ภาพสดกลับมาหลังจบรอบ; ไม่เจอปัญหา "Invalid status" แบบ digiCamControl; ค่าที่รายงาน shutter/F เป็น "?"

## เปิดใช้
1. ปิด digiCamControl, EOS Utility, NX Tether (กล้องคุยได้ทีละโปรแกรม)
2. แก้ `local.json` (Start menu → **Photobooth ตั้งค่า**; จากโค้ด: `app/config/local.json`)
   - โหมด Event: ใน `"studio"` เพิ่ม `"camera": "builtin"`
   - โหมดตู้: `"camera": { "driver": "builtin" }` — ค่า shutter/F/ISO/WB และเวลารอรูป ใช้ `camera.digicam.exposure` กับ `camera.digicam.captureTimeoutMs` ชุดเดิม (docs/DIGICAM-SETUP.md ข้อ 2-3)
3. เปิด Photobooth ใหม่ ถอยกลับวิธีเดิม = เปลี่ยนเป็น `"digicam"`

## รูปไปไหน
| โหมด | เก็บใน SD card | ลงคอม |
|---|---|---|
| Event | ✅ ทุกไฟล์ | เฉพาะ JPEG → `studio.inputDir` ชื่อเดิมจากกล้อง ชื่อซ้ำเติม `_2` ไม่เขียนทับ |
| ตู้ | ❌ ส่งตรงเข้าคอม (การ์ดไม่เต็ม) | โฟลเดอร์ของรอบนั้น |

รูปที่โอนมาไม่ครบจะดึงใหม่ให้ (รวม 3 ครั้ง) ถ้ายังไม่ได้ โหมด Event แจ้งชื่อไฟล์บนจอ ให้ก๊อปจาก SD card

## ดูแลตัวเอง
- ตัวคุมกล้องปิดเองหรือค้าง → เปิดใหม่ใน ~2 วินาที; รูปโอนนานเกิน 60 วินาที หรือไม่เห็นกล้องครบ 1 นาที → เปิดตัวใหม่
- ตู้: ถ่ายไม่สำเร็จ → หน้า RecoverCamera เปิดตัวใหม่แล้วถ่ายซ้ำ (DEC-026)
- ภาพสดปิดเองเมื่อไม่มีใครดู 10 วินาที
- log: `camera.program_started`, `camera.program_ended`, `camera.program_restart`, `camera.photo_failed`, `camera.program`

## ทดสอบกับกล้องจริง (ทำทีละยี่ห้อ)
ตั้งกล้องโหมด M, JPEG หรือ RAW+JPEG (ตู้: JPEG เท่านั้น)
- [ ] เสียบสาย เปิดกล้อง → ชื่อรุ่นขึ้นในแถบกล้อง
- [ ] กดชัตเตอร์ที่กล้อง 1 รูป แล้วรัว 10 รูป → เข้าครบ และใน SD card มีครบ
- [ ] "ถ่ายจากคอม 1 รูป" และเปลี่ยน Shutter / F / ISO → กล้องเปลี่ยนตาม
- [ ] ดึงสาย USB แล้วเสียบกลับ, ปิด-เปิดกล้อง, ถอดแบต → กลับมาเองภายใน ~1 นาที
- [ ] วางไว้ 30 นาทีแล้วถ่าย (กล้องหลับ)
- [ ] ตู้: ภาพสดขึ้นระหว่างนับถอยหลัง ถ่ายครบรอบ แล้วลองดึงสายกลางรอบ
- [ ] ถ่ายต่อเนื่อง 200 รูป → จำนวนในโปรแกรมเท่ากับใน SD card

User ตัดสินใจเอา digiCamControl (90 MB) ออกจากตัวติดตั้งก่อนรายการนี้ครบ (DEC-060)

## สร้างจากโค้ด
`npm run build:camera` (รันให้เองใน `npm run dist:win`) — ใช้ C# compiler ที่มากับ Windows และคัดลอกไลบรารีจาก digiCamControl 2.1.7 ที่ติดตั้งในเครื่องพัฒนา → `app/vendor/camera/` (ไม่อยู่ใน git)
- โค้ด: `app/camera/PhotoboothCamera.cs`; ฝั่ง Photobooth: `src/main/drivers/camera/cameraProgram.ts`, `builtin.ts`, `src/main/studio/builtinTether.ts`
- กล้องจำลอง: ตั้ง environment variable `PHOTOBOOTH_SIM_CAMERA` = path ของไฟล์ JPEG ก่อนเปิดโปรแกรม (ชื่อกล้องจะขึ้น "Simulated camera")
- ห้ามแจก/ขายก่อนตรวจเงื่อนไข `EDSDK.dll`, `EdsImage.dll` ของ Canon (docs/INSTALLER.md)
