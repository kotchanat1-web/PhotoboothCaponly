# แจ้งเตือนเข้า LINE เมื่อตู้มีปัญหา (DEC-026, ADM-4)

```
ตู้ทุกเครื่อง ──ทุก 1 นาที──► server (Cloudflare) ──เมื่อมีการเปลี่ยนแปลง──► LINE ของทีมงาน
```
ใช้กับโหมด kiosk ที่ `payment.provider` เป็น `"server"` (ใช้ที่อยู่และรหัสตู้ชุดเดียวกับระบบเงิน ไม่ต้องตั้งเพิ่มที่ตู้)

| ข้อความ | เมื่อไร |
|---|---|
| 🔴 กล้อง / ปริ้นเตอร์ / ระบบชำระเงินไม่พร้อม | เสียต่อเนื่องอย่างน้อย 1 นาที |
| 🟢 แก้แล้ว | หายแล้ว |
| 🔴 ขาดการติดต่อ | server ไม่ได้ยินจากตู้เกิน 5 นาที (ไฟดับ เน็ตหลุด โปรแกรมค้าง) |
| 🟢 กลับมาออนไลน์แล้ว | ตู้ติดต่อได้อีกครั้ง |
| ⚠️ ลูกค้าจ่ายแล้วแต่ไม่ได้รูป | ทันที พร้อมเลข session |
| ⚠️ เงินเข้าหลังลูกค้ายกเลิก | ต้องชดเชย |

ปิดโปรแกรมตามปกติ (หรือปิด Windows) ไม่แจ้งเตือน; ปัญหาเดิมแจ้งครั้งเดียว; หลายเรื่องพร้อมกันรวมเป็นข้อความเดียว

## ตั้งค่า (User ทำเอง — ห้ามส่ง token ในแชท)
ชื่อเมนูของ LINE อาจต่างไปเล็กน้อย *(อนุมาน)*
1. สร้าง LINE Official Account (ฟรี) แล้วเปิดใช้ **Messaging API** ในหน้าตั้งค่าของบัญชี
2. ใน LINE Developers Console เลือก channel นั้น
   - แท็บ **Messaging API** → Channel access token → Issue → คัดลอก
   - แท็บ **Basic settings** → Your user ID (ขึ้นต้น `U`) → คัดลอก
3. ใช้ LINE ของตัวเองเพิ่มบัญชีนั้นเป็นเพื่อน (ไม่เพิ่ม = ไม่ได้รับข้อความ)
4. ใน `server/`:
   ```
   npx wrangler d1 migrations apply photobooth --remote   # ครั้งเดียว ก่อน deploy
   npx wrangler deploy
   npx wrangler secret put LINE_TOKEN     # วาง channel access token
   npx wrangler secret put LINE_TO        # วาง user ID
   ```
5. ทดสอบ: ใส่ข้อความแล้วรอไม่เกิน 1 นาที
   ```
   npx wrangler d1 execute photobooth --remote --command "INSERT INTO alerts (at, text) VALUES (strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'ทดสอบแจ้งเตือน')"
   ```
   ไม่มา → ดู `SELECT * FROM audit WHERE event = 'alert.send_failed' ORDER BY id DESC LIMIT 3`

แพ็กเกจฟรีของ LINE จำกัดจำนวนข้อความต่อเดือน ตรวจจำนวนล่าสุดในหน้าบัญชี LINE

## ดูสถานะทุกตู้ตอนนี้
```
npx wrangler d1 execute photobooth --remote --command "SELECT b.name, s.version, s.state, s.last_seen, s.problems, s.closed FROM booths b LEFT JOIN booth_status s ON s.booth_id = b.id"
```

## หน้าหลังบ้าน (DEC-047)
เปิด `https://<server>/admin` (รหัสผ่าน ADMIN_PASSWORD)
- **สถานะเครื่อง** (หน้าแรก): ทุกตู้ตอนนี้ + CPU / Memory / ดิสก์ว่าง, รีเฟรชเองทุก 30 วินาที
- **ประวัติปัญหาของเครื่อง**: ทุกปัญหา เริ่ม-จบ-นานเท่าไร + สรุปเครื่องไหนเสียบ่อย
- **แจ้งเตือน LINE**: เปิด/ปิดรายเครื่อง, เวลาเปิด-ปิดร้าน (นอกเวลาไม่แจ้ง), ปิดชั่วคราว
