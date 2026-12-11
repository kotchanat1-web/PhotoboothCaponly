# ตัวติดตั้ง Photobooth (DEC-025)

ไฟล์เดียว `Photobooth-Setup-<เวอร์ชัน>.exe` ลง Photobooth, กรอบทั้งหมดใน `Templates/` และ digiCamControl 2.1.7 (ข้ามถ้าเครื่องมีอยู่แล้ว) ไม่ต้องลง Node.js
ตัวคุมกล้องของเราเอง (docs/CAMERA-BUILTIN.md) อยู่ในตัวติดตั้งด้วย เมื่อผ่านกล้องจริงแล้วจะเลิกแนบ digiCamControl

## ลงเครื่องใหม่ (Windows 10/11 x64)
1. คัดลอก `Photobooth-Setup-….exe` กับ `local.json` ไว้ **โฟลเดอร์เดียวกัน** (เช่นใน USB drive)
   - `local.json` มีรหัสอัปโหลดรูป ห้ามส่งให้คนอื่นหรือขึ้น GitHub
   - ไม่มี `local.json` ก็ลงได้: ได้โหมด studio งาน `event1` แต่รูปไม่ขึ้นเว็บ
2. ดับเบิลคลิกตัวติดตั้ง
   - "Windows protected your PC" → More info → Run anyway (ตัวติดตั้งไม่มีใบรับรอง)
   - Windows ขอสิทธิ์ผู้ดูแลเครื่อง → Yes (สำหรับ digiCamControl)
3. โปรแกรมเปิดเอง; ถ้า Windows Firewall ถาม ให้อนุญาต Private (ใช้กับ iPad)

## เปลี่ยนงาน / แก้ค่า
เปลี่ยนงาน: หน้า **"งาน"** ในโปรแกรม (docs/STUDIO-SETUP.md) ไม่ต้องแก้ไฟล์

ค่าอื่น: Start menu → **Photobooth ตั้งค่า** (เปิด `%APPDATA%\photobooth\local.json`) แก้แล้วเปิดโปรแกรมใหม่
- path ใช้ `/`; พิมพ์ผิดรูปแบบ โปรแกรมจะบอกไฟล์และตำแหน่งที่ผิด
- โฟลเดอร์ `inputDir` สร้างให้เอง เมื่อใช้ digiCamControl
- เพิ่มกรอบโดยไม่ทำตัวติดตั้งใหม่: ตั้ง `"paths": { "templatesDir": "C:/.../Templates" }` (ใช้แทนชุดที่มากับตัวติดตั้งทั้งหมด)

## ลงทับ / ถอน
- ลงทับเพื่ออัปเดตได้ ค่าตั้งและรูปของงานยังอยู่; ถ้ามี `local.json` ข้างตัวติดตั้ง จะถามก่อนแทนที่ (ของเดิมเก็บเป็น `local.json.old`)
- ถอน Photobooth ไม่ลบรูป/ค่าตั้งใน `%APPDATA%\photobooth` และไม่ถอน digiCamControl

## สร้างตัวติดตั้ง
1. วาง `digiCamControlsetup_2.1.7.0.exe` (ตัวเต็มจาก digicamcontrol.com) ใน `app/vendor/` — ไม่อยู่ใน git
   - SHA-256 ของไฟล์ที่ใช้: `E1F47E28C5073FE190A77353AF1496508CDCE48F7390F516C666AD1BA365AECF`
2. ติดตั้ง digiCamControl ตัวนั้นในเครื่องพัฒนา (ตัวคุมกล้องของเราคัดลอกไลบรารีจากที่นั่น, DEC-027)
3. `cd app` แล้ว `npm run get:mediapipe` (โมเดลจับจุดบนหน้า DEC-057 ลง `app/vendor/mediapipe/` ตรวจ SHA-256 ให้) แล้ว `npm run dist:win` → `app/dist/Photobooth-Setup-<version>.exe`

## ก่อนขายหรือแจกให้คนอื่น
- digiCamControl อนุญาตให้แจกต่อพร้อมประกาศลิขสิทธิ์ (`THIRD-PARTY.txt`) แต่ภายในมี (และใน `resources/camera`) `EDSDK.dll` / `EdsImage.dll` ของ Canon — ต้องตรวจเงื่อนไขการแจกต่อของ Canon ก่อน *(อนุมาน: มีเงื่อนไขแยก)*
