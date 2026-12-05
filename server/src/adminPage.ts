// DEC-034: the sales report page. Plain HTML + a little script; data comes from /admin/report.
export const REPORT_PAGE = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>ยอดขายตู้ถ่ายรูป</title>
<link rel="icon" href="data:," />
<style>
  :root { --ink: #1d1b1a; --soft: #6b6461; --line: #e4dfdc; --paper: #f7f5f3; --red: #8c1219; --green: #1f6b3a; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 'Sukhumvit Set', 'Noto Sans Thai', 'Leelawadee UI', system-ui, sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 24px 18px 48px; }
  h1 { font-size: 24px; margin: 0 0 16px; }
  h2 { font-size: 18px; margin: 32px 0 10px; }
  .bar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 20px; }
  input, a.button { font: inherit; padding: 9px 12px; border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--ink); }
  a.button { background: var(--red); color: #fff; border-color: var(--red); text-decoration: none; font-weight: 700; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .card { background: #fff; border-radius: 12px; padding: 14px 16px; box-shadow: 0 1px 2px #0000000f; }
  .card b { display: block; font-size: 26px; font-variant-numeric: tabular-nums; }
  .card span { color: var(--soft); font-size: 14px; }
  .card.net b { color: var(--green); }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 12px; overflow: hidden; font-variant-numeric: tabular-nums; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
  th:first-child, td:first-child, .left { text-align: left; }
  th { background: #f1edea; font-weight: 600; font-size: 14px; }
  tfoot td { font-weight: 700; }
  .scroll { overflow-x: auto; }
  .warn { background: #fff4e5; border-radius: 10px; padding: 10px 14px; margin: 14px 0; }
  .soft { color: var(--soft); }
</style>
</head>
<body>
<main>
  <h1>ยอดขายตู้ถ่ายรูป</h1>
  <div class="bar">
    <label>เดือน <input type="month" id="month" /></label>
    <a class="button" id="csv" href="#">ดาวน์โหลดไฟล์ Excel (CSV)</a>
    <span class="soft" id="status"></span>
  </div>
  <div class="cards">
    <div class="card"><span>ยอดที่ลูกค้าจ่าย</span><b id="amount">-</b></div>
    <div class="card"><span>ค่าธรรมเนียม Omise รวม VAT</span><b id="fee">-</b></div>
    <div class="card net"><span>ยอดสุทธิเข้าบัญชี</span><b id="net">-</b></div>
    <div class="card"><span>จำนวนรอบ / รูปที่พิมพ์</span><b id="count">-</b></div>
  </div>
  <div class="warn" id="missing" hidden></div>
  <div class="warn" id="refund" hidden></div>
  <h2>รายวัน</h2>
  <div class="scroll"><table><thead><tr><th>วันที่</th><th>รอบ</th><th>รูป</th><th>ยอดจ่าย</th><th>ค่าธรรมเนียม</th><th>VAT</th><th>สุทธิ</th></tr></thead><tbody id="days"></tbody><tfoot id="daysTotal"></tfoot></table></div>
  <h2>แยกตามตู้</h2>
  <div class="scroll"><table><thead><tr><th>ตู้</th><th>รอบ</th><th>รูป</th><th>ยอดจ่าย</th><th>ค่าธรรมเนียม</th><th>VAT</th><th>สุทธิ</th></tr></thead><tbody id="booths"></tbody></table></div>
  <h2>ทุกรายการ</h2>
  <div class="scroll"><table><thead><tr><th>วันที่</th><th class="left">เวลา</th><th class="left">ตู้</th><th>รูป</th><th>ยอดจ่าย</th><th>ค่าธรรมเนียม</th><th>VAT</th><th>สุทธิ</th><th class="left">หมายเหตุ</th></tr></thead><tbody id="rows"></tbody></table></div>
  <p class="soft">เวลาไทย นับเฉพาะรายการที่จ่ายสำเร็จ ค่าธรรมเนียมเป็นตัวเลขที่ Omise คิดจริงในแต่ละรายการ</p>
</main>
<script>
  const $ = (id) => document.getElementById(id)
  const money = (s) => s == null ? '-' : (s / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const td = (text, cls) => { const c = document.createElement('td'); c.textContent = text; if (cls) c.className = cls; return c }
  const tr = (cells) => { const r = document.createElement('tr'); r.append(...cells); return r }
  const sumCells = (s) => [td(s.count), td(s.prints), td(money(s.amount)), td(money(s.fee)), td(money(s.vat)), td(money(s.net))]
  const now = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7)
  $('month').value = new URLSearchParams(location.search).get('month') || now
  async function load() {
    const month = $('month').value
    if (!month) return
    history.replaceState(null, '', '?month=' + month)
    $('csv').href = '/admin/report.csv?month=' + month
    $('status').textContent = 'กำลังโหลด'
    const r = await fetch('/admin/report?month=' + month)
    if (!r.ok) { $('status').textContent = 'โหลดไม่สำเร็จ (' + r.status + ')'; return }
    const d = await r.json()
    $('status').textContent = ''
    $('amount').textContent = money(d.total.amount)
    $('fee').textContent = money(d.total.fee + d.total.vat)
    $('net').textContent = money(d.total.net)
    $('count').textContent = d.total.count + ' / ' + d.total.prints
    $('missing').hidden = !d.total.feeMissing
    $('missing').textContent = d.total.feeMissing + ' รายการยังไม่ได้ค่าธรรมเนียมจาก Omise (ระบบดึงให้ทุกนาที) ยอดสุทธิจึงยังไม่ครบ'
    const refunds = d.rows.filter((x) => x.refundDue)
    $('refund').hidden = !refunds.length
    $('refund').textContent = refunds.length + ' รายการ ลูกค้ายกเลิกแล้วเงินเข้า ต้องคืนเงินเอง: ' + refunds.map((x) => x.date + ' ' + x.time + ' ' + money(x.amount) + ' บาท').join(', ')
    $('days').replaceChildren(...d.days.map((x) => tr([td(x.date), ...sumCells(x)])))
    $('daysTotal').replaceChildren(tr([td('รวม'), ...sumCells(d.total)]))
    $('booths').replaceChildren(...d.booths.map((x) => tr([td(x.name), ...sumCells(x)])))
    $('rows').replaceChildren(...d.rows.map((x) => tr([td(x.date), td(x.time, 'left'), td(x.booth, 'left'), td(x.qty), td(money(x.amount)), td(money(x.fee)), td(money(x.vat)), td(money(x.net)), td(x.refundDue ? 'ต้องคืนเงิน' : x.fee == null ? 'รอค่าธรรมเนียม' : '', 'left')])))
  }
  $('month').onchange = load
  load()
</script>
</body>
</html>
`
