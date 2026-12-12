# ตัวติดตั้ง Photobooth (DEC-025)

ไฟล์เดียว `Photobooth-Setup-<เวอร์ชัน>.exe` ลง Photobooth, กรอบทั้งหมดใน `Templates/` และตัวคุมกล้องของเราเอง ไม่ต้องลง Node.js หรือ digiCamControl
ตั้งแต่ 0.24.2 ไม่แนบ digiCamControl แล้ว (DEC-060): ตัวคุมกล้อง (docs/CAMERA-BUILTIN.md) ใช้ไลบรารีกล้องที่อยู่ใน `resources\camera` เอง; ใช้ `camera.driver: "builtin"` (โหมดตู้/Event/หนังสือพิมพ์) และ `studio.camera: "builtin"` (ค่าเริ่มต้น)
- จะใช้ `"digicam"` ต้องลง digiCamControl 2.1.7 เอง

## ลงเครื่องใหม่ (Windows 10/11 x64)
1. คัดลอก `Photobooth-Setup-….exe` กับ `local.json` ไว้ **โฟลเดอร์เดียวกัน** (เช่นใน USB drive)
   - `local.json` มีรหัสอัปโหลดรูป ห้ามส่งให้คนอื่นหรือขึ้น GitHub
   - ไม่มี `local.json` ก็ลงได้: ได้โหมด studio งาน `event1` แต่รูปไม่ขึ้นเว็บ
2. ดับเบิลคลิกตัวติดตั้ง
   - "Windows protected your PC" → More info → Run anyway (ตัวติดตั้งไม่มีใบรับรอง)
3. โปรแกรมเปิดเอง; ถ้า Windows Firewall ถาม ให้อนุญาต Private (ใช้กับ iPad)

## เปลี่ยนงาน / แก้ค่า
เปลี่ยนงาน: หน้า **"งาน"** ในโปรแกรม (docs/STUDIO-SETUP.md) ไม่ต้องแก้ไฟล์

ค่าอื่น: Start menu → **Photobooth ตั้งค่า** (เปิด `%APPDATA%\photobooth\local.json`) แก้แล้วเปิดโปรแกรมใหม่
- path ใช้ `/`; พิมพ์ผิดรูปแบบ โปรแกรมจะบอกไฟล์และตำแหน่งที่ผิด
- โฟลเดอร์ `inputDir` สร้างให้เอง
- เพิ่มกรอบโดยไม่ทำตัวติดตั้งใหม่: ตั้ง `"paths": { "templatesDir": "C:/.../Templates" }` (ใช้แทนชุดที่มากับตัวติดตั้งทั้งหมด)

## ลงทับ / ถอน
- ลงทับเพื่ออัปเดตได้ ค่าตั้งและรูปของงานยังอยู่; ถ้ามี `local.json` ข้างตัวติดตั้ง จะถามก่อนแทนที่ (ของเดิมเก็บเป็น `local.json.old`)
- ถอน Photobooth ไม่ลบรูป/ค่าตั้งใน `%APPDATA%\photobooth` และไม่ถอน digiCamControl ที่เคยลงจากรุ่นเก่า

## สร้างตัวติดตั้ง
1. ติดตั้ง digiCamControl 2.1.7 ในเครื่องพัฒนา (ตัวคุมกล้องของเราคัดลอกไลบรารีจากที่นั่นตอน build, DEC-027) — ตัวติดตั้งไม่ได้แนบมันแล้ว
   - SHA-256 ของตัวติดตั้งที่ใช้ (`digiCamControlsetup_2.1.7.0.exe`): `E1F47E28C5073FE190A77353AF1496508CDCE48F7390F516C666AD1BA365AECF`
2. `cd app` แล้ว `npm run get:mediapipe` (โมเดลจับจุดบนหน้า DEC-057 ลง `app/vendor/mediapipe/` ตรวจ SHA-256 ให้) แล้ว `npm run dist:win` → `app/dist/Photobooth-Setup-<version>.exe`

## ก่อนขายหรือแจกให้คนอื่น
- ไลบรารีของ digiCamControl (MIT) ใน `resources/camera` แจกต่อได้พร้อมประกาศลิขสิทธิ์ (`THIRD-PARTY.txt`) แต่ในนั้นมี `EDSDK.dll` / `EdsImage.dll` ของ Canon — ต้องตรวจเงื่อนไขการแจกต่อของ Canon ก่อน *(อนุมาน: มีเงื่อนไขแยก)*
