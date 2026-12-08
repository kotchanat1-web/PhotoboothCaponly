// DEC-034 / DEC-047: the back office. One plain HTML page (no outside files); ?action= picks the screen, data comes from /admin/*.
// Look follows the owner's earlier system: blue top bar, "รายงาน" menu, a filter box, tables with light-blue headers.
// Note: this is a template literal — the script below must not use backticks or dollar-brace.
export const REPORT_PAGE = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Photobooth หลังบ้าน</title>
<link rel="icon" href="data:," />
<style>
  :root { --blue: #0d6efd; --blue-dark: #0a58ca; --head: #cfe2ff; --line: #dee2e6; --ink: #212529; --soft: #6c757d;
          --ok: #198754; --bad: #dc3545; --warn: #fd7e14; --off: #6c757d; --bg: #f8f9fa; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 'Sarabun', 'Noto Sans Thai', 'Leelawadee UI', system-ui, sans-serif; }
  nav { background: var(--blue); color: #fff; position: sticky; top: 0; z-index: 10; box-shadow: 0 2px 4px #0002; }
  .navin { max-width: 1280px; margin: 0 auto; display: flex; align-items: center; flex-wrap: wrap; padding: 0 16px; min-height: 56px; }
  .brand { font-size: 19px; font-weight: 600; color: #fff; text-decoration: none; margin-right: 24px; padding: 10px 0; }
  .burger { display: none; margin-left: auto; background: none; border: 1px solid #fff8; border-radius: 6px; color: #fff; font-size: 20px; padding: 2px 10px; cursor: pointer; }
  .menu { display: flex; gap: 4px; align-items: center; flex: 1; }
  .menu a, .menu button.drop { color: #ffffffd9; text-decoration: none; padding: 8px 12px; border-radius: 6px; background: none; border: 0; font: inherit; cursor: pointer; }
  .menu a:hover, .menu button.drop:hover, .menu a.on { color: #fff; background: #ffffff1f; }
  .dd { position: relative; }
  .dd-list { display: none; position: absolute; top: 100%; left: 0; background: #fff; min-width: 260px; border-radius: 6px; box-shadow: 0 6px 18px #0003; padding: 6px 0; }
  .dd.open .dd-list { display: block; }
  .menu .dd-list a { display: block; color: var(--ink); padding: 7px 16px; border-radius: 0; }
  .menu .dd-list a:hover, .menu .dd-list a.on { background: #e9ecef; color: var(--ink); }
  .dd-list hr { border: 0; border-top: 1px solid var(--line); margin: 6px 0; }
  .menu a.alarm { margin-left: auto; background: var(--bad); color: #fff; border-radius: 20px; padding: 3px 12px; font-size: 14px; }
  @media (max-width: 860px) {
    .burger { display: block; }
    .menu { display: none; flex-basis: 100%; flex-direction: column; align-items: stretch; padding-bottom: 10px; }
    nav.open .menu { display: flex; }
    .dd-list { position: static; box-shadow: none; background: #ffffff14; }
    .menu .dd-list a { color: #fff; }
    .menu .dd-list a:hover, .menu .dd-list a.on { background: #ffffff1f; color: #fff; }
    .menu a.alarm { margin: 6px 0 0; align-self: flex-start; }
  }
  main { max-width: 1280px; margin: 0 auto; padding: 20px 16px 48px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 14px 16px; margin-bottom: 16px; }
  form.filters { display: flex; flex-wrap: wrap; gap: 12px 18px; align-items: flex-end; }
  form.filters label { display: flex; flex-direction: column; gap: 4px; font-size: 14px; color: var(--soft); }
  form.filters label.check { flex-direction: row; align-items: center; gap: 6px; color: var(--ink); padding-bottom: 8px; }
  select, input[type=date], input[type=time] { font: inherit; padding: 6px 10px; border: 1px solid #ced4da; border-radius: 6px; background: #fff; color: var(--ink); }
  form.filters select, form.filters input[type=date] { min-width: 160px; }
  .btn { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid var(--blue); background: var(--blue); color: #fff; cursor: pointer; text-decoration: none; display: inline-block; }
  .btn:hover { background: var(--blue-dark); }
  .btn.ok { background: var(--ok); border-color: var(--ok); }
  .btn.sm { padding: 3px 10px; font-size: 14px; }
  .btn:disabled { opacity: .6; cursor: default; }
  h1 { font-size: 22px; font-weight: 600; margin: 4px 0 12px; }
  h2 { font-size: 18px; font-weight: 600; margin: 24px 0 10px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .tile { background: #fff; border: 1px solid var(--line); border-left: 5px solid var(--blue); border-radius: 8px; padding: 10px 14px; }
  .tile b { display: block; font-size: 24px; font-variant-numeric: tabular-nums; }
  .tile span { color: var(--soft); font-size: 14px; }
  .tile.ok { border-left-color: var(--ok); } .tile.bad { border-left-color: var(--bad); } .tile.warn { border-left-color: var(--warn); } .tile.off { border-left-color: var(--off); }
  .scroll { overflow-x: auto; background: #fff; border: 1px solid var(--line); border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; vertical-align: top; }
  th { background: var(--head); font-weight: 600; font-size: 14px; }
  tbody tr:nth-child(even) { background: #f8fbff; }
  td.n, th.n { text-align: right; }
  td.wrap { white-space: normal; min-width: 220px; }
  tfoot td { font-weight: 700; background: #f1f3f5; }
  .empty { text-align: center; color: var(--soft); padding: 18px; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 20px; font-size: 13px; color: #fff; }
  .b-ok { background: var(--ok); } .b-problem, .b-offline { background: var(--bad); } .b-closed, .b-never { background: var(--off); } .b-mute { background: var(--warn); margin-left: 6px; }
  .hot { color: var(--bad); font-weight: 600; }
  .soft { color: var(--soft); font-size: 14px; }
  .note { background: #fff3cd; border: 1px solid #ffe69c; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; }
  .err { background: #f8d7da; border: 1px solid #f1aeb5; }
  .prob { display: block; }
</style>
</head>
<body>
<nav id="nav">
  <div class="navin">
    <a class="brand" href="?">Photobooth หลังบ้าน</a>
    <button class="burger" id="burger" aria-label="เมนู">&#9776;</button>
    <div class="menu">
      <a href="?" data-act="">หน้าหลัก</a>
      <div class="dd" id="dd">
        <button class="drop" id="ddBtn" type="button">รายงาน &#9662;</button>
        <div class="dd-list">
          <a href="?action=transaction-list" data-act="transaction-list">รายการรับชำระ - ทั้งหมด</a>
          <a href="?action=transaction-daily" data-act="transaction-daily">สรุปรายวัน</a>
          <a href="?action=transaction-sum" data-act="transaction-sum">สรุปรวมตามเครื่อง</a>
          <hr />
          <a href="?action=booth-status" data-act="booth-status">สถานะเครื่อง</a>
          <a href="?action=problems" data-act="problems">ประวัติปัญหาของเครื่อง</a>
          <a href="?action=alerts" data-act="alerts">แจ้งเตือน LINE</a>
        </div>
      </div>
      <a class="alarm" id="alarm" href="?action=booth-status" hidden></a>
    </div>
  </div>
</nav>
<main id="main"><p class="soft">กำลังโหลด</p></main>
<script>
  const $ = (id) => document.getElementById(id)
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
      else if (k === 'text') e.textContent = v
      else e.setAttribute(k, v === true ? '' : v)
    }
    e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false))
    return e
  }
  const money = (s) => s == null ? '-' : (s / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)
  const thTime = (iso) => iso ? new Date(Date.parse(iso) + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : '-'
  const dur = (m) => m < 60 ? m + ' นาที' : m < 1440 ? Math.floor(m / 60) + ' ชม. ' + (m % 60) + ' นาที' : Math.floor(m / 1440) + ' วัน ' + Math.floor((m % 1440) / 60) + ' ชม.'
  const ago = (iso) => {
    if (!iso) return ''
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
    return m < 1 ? 'เมื่อสักครู่' : dur(m) + 'ที่แล้ว'
  }
  const HEALTH = { ok: 'ปกติ', problem: 'มีปัญหา', offline: 'ขาดการติดต่อ', closed: 'ปิดโปรแกรม', never: 'ยังไม่เคยรายงาน' }
  const CODES = { CAMERA: 'กล้อง', PRINTER: 'ปริ้นเตอร์', PAYMENT: 'ระบบชำระเงิน', DISK: 'พื้นที่ดิสก์', MEMORY: 'หน่วยความจำ', OFFLINE: 'ขาดการติดต่อ', INCIDENT: 'เหตุการณ์ (เช่น จ่ายแล้วไม่ได้รูป)' }
  const params = new URLSearchParams(location.search)
  const action = params.get('action') || ''
  let booths = []

  // absolute: a page opened as http://user:pass@host/ cannot fetch relative addresses
  const api = (path) => location.origin + path
  async function get(path) {
    const r = await fetch(api(path))
    if (!r.ok) throw new Error('โหลดไม่สำเร็จ (' + r.status + ')')
    return r.json()
  }
  const show = (...nodes) => $('main').replaceChildren(...nodes.flat().filter(Boolean))

  $('burger').onclick = () => $('nav').classList.toggle('open')
  $('ddBtn').onclick = (e) => { e.stopPropagation(); $('dd').classList.toggle('open') }
  document.addEventListener('click', () => $('dd').classList.remove('open'))
  for (const a of document.querySelectorAll('[data-act]')) if (a.dataset.act === action) a.classList.add('on')

  /** The filter box every report uses; submitting reloads the page with the values in the address. */
  function filters(opts) {
    opts = opts || {}
    const from = params.get('from') || today()
    const to = params.get('to') || today()
    const booth = params.get('booth') || ''
    const query = new URLSearchParams({ from: from, to: to, booth: booth })
    const node = el('form', { class: 'card filters', method: 'get' },
      el('input', { type: 'hidden', name: 'action', value: action }),
      el('label', {}, 'เครื่อง', el('select', { name: 'booth' }, el('option', { value: '', text: 'ทั้งหมด' }), booths.map((b) => el('option', { value: b.id, text: b.name, selected: booth === b.id })))),
      opts.byBooth ? el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'by', value: 'booth', checked: params.get('by') === 'booth' }), 'แยกตามเครื่อง') : null,
      el('label', {}, 'ตั้งแต่วันที่', el('input', { type: 'date', name: 'from', value: from })),
      el('label', {}, 'ถึงวันที่', el('input', { type: 'date', name: 'to', value: to })),
      el('div', {}, el('button', { class: 'btn', type: 'submit', text: 'แสดงรายงาน' })),
      opts.csv ? el('div', {}, el('a', { class: 'btn ok', href: '/admin/report.csv?' + query, text: 'ส่งออก Excel' })) : null)
    return { node: node, query: query }
  }
  const td = (text, cls) => el('td', { class: cls, text: text == null ? '' : String(text) })
  const N = (t) => ({ t: t, n: true })
  const table = (heads, rows, foot) => el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, heads.map((h) => el('th', { class: h.n ? 'n' : null, text: h.t || h })))),
    el('tbody', {}, rows.length ? rows : el('tr', {}, el('td', { class: 'empty', colspan: heads.length, text: 'ไม่มีข้อมูล' }))),
    foot ? el('tfoot', {}, foot) : null))
  const SUM_HEADS = [N('จำนวนครั้ง'), N('จำนวนรูป'), N('จำนวนเงิน'), N('ค่าธรรมเนียม'), N('ยอดสุทธิ')]
  const sumCells = (s) => [td(s.count, 'n'), td(s.prints, 'n'), td(money(s.amount), 'n'), td(money(s.fee + s.vat), 'n'), td(money(s.net), 'n')]
  function warnings(d) {
    const out = []
    if (d.total.feeMissing) out.push(el('div', { class: 'note', text: d.total.feeMissing + ' รายการยังไม่ได้ค่าธรรมเนียมจาก Omise (ระบบดึงให้ทุกนาที) ยอดสุทธิจึงยังไม่ครบ' }))
    const refunds = d.rows.filter((x) => x.refundDue)
    if (refunds.length) out.push(el('div', { class: 'note err', text: refunds.length + ' รายการ ลูกค้ายกเลิกแล้วเงินเข้า ต้องคืนเงินเอง: ' + refunds.map((x) => x.date + ' ' + x.time + ' ' + money(x.amount) + ' บาท').join(', ') }))
    return out
  }

  async function transactions() {
    const f = filters({ csv: true })
    const d = await get('/admin/report?' + f.query)
    show(f.node, warnings(d), el('h1', { text: 'รายการรับชำระ' }),
      table(['ลำดับ', 'วันที่', 'เครื่อง', 'ประเภท', N('จำนวนรูป'), N('จำนวนเงิน'), N('ค่าธรรมเนียม'), N('ยอดสุทธิ'), 'หมายเหตุ'],
        d.rows.map((x, i) => el('tr', {}, td(i + 1), td(x.date + ' ' + x.time), td(x.booth), td('PromptPay'), td(x.qty, 'n'), td(money(x.amount), 'n'),
          td(x.fee == null ? '-' : money(x.fee + x.vat), 'n'), td(money(x.net), 'n'), td(x.refundDue ? 'ต้องคืนเงิน' : x.fee == null ? 'รอค่าธรรมเนียม' : '', x.refundDue ? 'hot' : null))),
        d.rows.length ? el('tr', {}, td('รวม'), td(''), td(''), td(d.total.count + ' ครั้ง'), td(d.total.prints, 'n'), td(money(d.total.amount), 'n'), td(money(d.total.fee + d.total.vat), 'n'), td(money(d.total.net), 'n'), td('')) : null),
      el('p', { class: 'soft', text: 'เวลาไทย นับเฉพาะรายการที่จ่ายสำเร็จ ค่าธรรมเนียมรวม VAT ตามที่ Omise คิดจริง (Ksher เป็นค่าประมาณจากเรท) คูปองไม่ผ่าน server จึงไม่อยู่ในรายงานนี้' }))
  }

  async function daily() {
    const f = filters({ byBooth: true, csv: true })
    const d = await get('/admin/report?' + f.query)
    const chosen = booths.find((b) => b.id === params.get('booth'))
    const list = params.get('by') === 'booth' ? d.dayBooths : d.days.map((x) => Object.assign({}, x, { name: chosen ? chosen.name : 'ทุกเครื่อง' }))
    show(f.node, warnings(d), el('h1', { text: 'สรุปรายวัน' }),
      table(['ลำดับ', 'วันที่', 'เครื่อง'].concat(SUM_HEADS), list.map((x, i) => el('tr', {}, td(i + 1), td(x.date), td(x.name), sumCells(x))),
        list.length ? el('tr', {}, td('รวม'), td(''), td(''), sumCells(d.total)) : null))
  }

  async function sums() {
    const f = filters({ csv: true })
    const d = await get('/admin/report?' + f.query)
    show(f.node, warnings(d), el('h1', { text: 'สรุปรวมตามเครื่อง' }),
      el('div', { class: 'tiles' },
        el('div', { class: 'tile' }, el('span', { text: 'ยอดที่ลูกค้าจ่าย' }), el('b', { text: money(d.total.amount) })),
        el('div', { class: 'tile warn' }, el('span', { text: 'ค่าธรรมเนียมรวม VAT' }), el('b', { text: money(d.total.fee + d.total.vat) })),
        el('div', { class: 'tile ok' }, el('span', { text: 'ยอดสุทธิเข้าบัญชี' }), el('b', { text: money(d.total.net) })),
        el('div', { class: 'tile off' }, el('span', { text: 'จำนวนครั้ง / รูป' }), el('b', { text: d.total.count + ' / ' + d.total.prints }))),
      table(['ลำดับ', 'เครื่อง'].concat(SUM_HEADS), d.booths.map((x, i) => el('tr', {}, td(i + 1), td(x.name), sumCells(x))),
        d.booths.length ? el('tr', {}, td('รวม'), td(''), sumCells(d.total)) : null))
  }

  function metricCells(m) {
    if (!m) return [td('-', 'n'), td('-', 'n'), td('-', 'n')]
    const memUsed = m.memTotalMb ? Math.round(100 - (m.memFreeMb / m.memTotalMb) * 100) : null
    return [
      td(m.cpu == null ? '-' : m.cpu + ' %', 'n' + (m.cpu >= 90 ? ' hot' : '')),
      td(m.memFreeMb == null ? '-' : Math.round(m.memFreeMb).toLocaleString() + ' / ' + Math.round(m.memTotalMb || 0).toLocaleString() + ' MB', 'n' + (memUsed !== null && memUsed >= 90 ? ' hot' : '')),
      td(m.diskFreeGb == null ? '-' : m.diskFreeGb + ' GB', 'n' + (m.diskFreeGb < 5 ? ' hot' : ''))
    ]
  }
  function status() {
    const counts = { ok: 0, problem: 0, offline: 0, closed: 0, never: 0 }
    for (const b of booths) counts[b.health]++
    const rows = booths.map((b, i) => el('tr', {},
      td(i + 1), td(b.name),
      el('td', {}, el('span', { class: 'badge b-' + b.health, text: HEALTH[b.health] }), b.alerts.sendingNow ? null : el('span', { class: 'badge b-mute', text: 'ไม่แจ้ง LINE ตอนนี้' })),
      el('td', { class: 'wrap' },
        Object.entries(b.problems).map((p) => el('span', { class: 'prob hot', text: (CODES[p[0]] || p[0]) + ': ' + p[1] })),
        b.health === 'offline' ? el('span', { class: 'prob hot', text: 'ไม่ได้ยินจากเครื่องมา ' + ago(b.lastSeen) + ' ตรวจไฟ อินเทอร์เน็ต และโปรแกรม' }) : null),
      td(b.version || '-'), td(b.state || '-'), metricCells(b.metrics),
      el('td', {}, thTime(b.lastSeen), el('div', { class: 'soft', text: ago(b.lastSeen) }))))
    show(el('h1', { text: 'สถานะเครื่อง' }),
      el('div', { class: 'tiles' },
        el('div', { class: 'tile ok' }, el('span', { text: 'ปกติ' }), el('b', { text: counts.ok })),
        el('div', { class: 'tile bad' }, el('span', { text: 'มีปัญหา' }), el('b', { text: counts.problem })),
        el('div', { class: 'tile bad' }, el('span', { text: 'ขาดการติดต่อ' }), el('b', { text: counts.offline })),
        el('div', { class: 'tile off' }, el('span', { text: 'ปิดโปรแกรม / ยังไม่เคยรายงาน' }), el('b', { text: counts.closed + counts.never }))),
      table(['ลำดับ', 'เครื่อง', 'สถานะ', 'ปัญหาตอนนี้', 'version', 'หน้าจอ', N('CPU'), N('Memory ว่าง / ทั้งหมด'), N('ดิสก์ว่าง'), 'อัพเดตล่าสุด'], rows),
      el('p', { class: 'soft', text: 'เครื่องรายงานทุก 1 นาที เงียบเกิน 5 นาที = ขาดการติดต่อ หน้านี้รีเฟรชเองทุก 30 วินาที ดูย้อนหลังที่เมนู ประวัติปัญหาของเครื่อง' }))
  }

  async function problems() {
    const f = filters()
    const d = await get('/admin/problems?' + f.query)
    const long = (r) => r.code === 'INCIDENT' ? '-' : dur(r.minutes)
    show(f.node, el('h1', { text: 'ประวัติปัญหาของเครื่อง' }),
      el('h2', { text: 'สรุป: เครื่องไหนเสียเรื่องอะไรบ่อย' }),
      table(['เครื่อง', 'เรื่อง', N('จำนวนครั้ง'), N('รวมเวลาที่เสีย'), 'ตอนนี้'], d.summary.map((s) => el('tr', {}, td(s.booth), td(CODES[s.code] || s.code), td(s.count, 'n'), td(long(s), 'n'), td(s.open ? 'ยังไม่หาย' : 'หายแล้ว', s.open ? 'hot' : null)))),
      el('h2', { text: 'ทุกครั้ง (ล่าสุดก่อน)' }),
      table(['เริ่ม', 'จบ', N('นาน'), 'เครื่อง', 'เรื่อง', 'รายละเอียด'], d.rows.map((r) => el('tr', {}, td(r.start), td(r.end || 'ยังไม่หาย', r.end ? null : 'hot'), td(long(r), 'n'), td(r.booth), td(CODES[r.code] || r.code), td(r.message, 'wrap')))),
      el('p', { class: 'soft', text: 'นับปัญหาที่เริ่มในช่วงวันที่เลือก รวมกับปัญหาที่ยังไม่หาย เวลาไทย' }))
  }

  function alertRow(b, i) {
    const on = el('input', { type: 'checkbox', checked: b.alerts.enabled })
    const open = el('input', { type: 'time', value: b.alerts.openTime || '' })
    const close = el('input', { type: 'time', value: b.alerts.closeTime || '' })
    const mute = el('select', {},
      el('option', { value: '', text: b.alerts.mutedUntil ? 'ปิดถึง ' + thTime(b.alerts.mutedUntil).slice(5, 16) : 'ไม่ปิด' }),
      b.alerts.mutedUntil ? el('option', { value: '0', text: 'เปิดแจ้งเตือนเลย' }) : null,
      [[30, '30 นาที'], [60, '1 ชั่วโมง'], [180, '3 ชั่วโมง'], [720, '12 ชั่วโมง'], [1440, '1 วัน']].map((o) => el('option', { value: o[0], text: 'ปิด ' + o[1] })))
    const msg = el('span', { class: 'soft' })
    const save = el('button', { class: 'btn sm', type: 'button', text: 'บันทึก', onclick: async () => {
      save.disabled = true
      msg.textContent = ''
      const body = { enabled: on.checked, openTime: open.value, closeTime: close.value }
      if (mute.value !== '') body.muteMinutes = Number(mute.value)
      try {
        const r = await fetch(api('/admin/booths/' + encodeURIComponent(b.id) + '/alerts'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' }, body: JSON.stringify(body) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || r.status)
        booths = await get('/admin/booths')
        alerts()
      } catch (e) {
        msg.textContent = 'บันทึกไม่ได้: ' + (e.message || e)
        save.disabled = false
      }
    } })
    return el('tr', {}, td(i + 1), td(b.name),
      el('td', {}, el('label', {}, on, ' เปิด')), el('td', {}, open), el('td', {}, close), el('td', {}, mute),
      el('td', {}, el('span', { class: 'badge ' + (b.alerts.sendingNow ? 'b-ok' : 'b-mute'), text: b.alerts.sendingNow ? 'แจ้งอยู่' : 'ไม่แจ้ง' })),
      td(thTime(b.alerts.updatedAt)), el('td', {}, save, ' ', msg))
  }
  function alerts() {
    show(el('h1', { text: 'แจ้งเตือน LINE รายเครื่อง' }),
      table(['ลำดับ', 'เครื่อง', 'แจ้งเตือน', 'เวลาเปิด', 'เวลาปิด', 'ปิดแจ้งเตือนชั่วคราว', 'ตอนนี้', 'อัพเดตล่าสุด', ''], booths.map(alertRow)),
      el('p', { class: 'soft', text: 'นอกเวลาเปิด-ปิด หรือช่วงที่ปิดชั่วคราว ระบบยังเก็บปัญหาไว้ในประวัติ แต่ไม่ส่ง LINE ถ้าเครื่องยังเงียบอยู่ตอนถึงเวลาเปิด จะแจ้งตอนนั้น เว้นว่างทั้งสองช่อง = แจ้งตลอด 24 ชม.' }))
  }

  function alarm() {
    const bad = booths.filter((b) => b.health === 'problem' || b.health === 'offline').length
    $('alarm').hidden = !bad
    $('alarm').textContent = bad + ' เครื่องมีปัญหา'
  }

  const screens = { 'transaction-list': transactions, 'transaction-daily': daily, 'transaction-sum': sums, 'booth-status': status, problems: problems, alerts: alerts }
  ;(async () => {
    try {
      booths = await get('/admin/booths')
      alarm()
      await (screens[action] || status)()
    } catch (e) {
      show(el('div', { class: 'note err', text: String(e.message || e) }))
    }
  })()
  // the status screen (and the red count in the bar) keeps itself current
  setInterval(async () => {
    try {
      booths = await get('/admin/booths')
      alarm()
      if (action === '' || action === 'booth-status') status()
    } catch (e) {}
  }, 30000)
</script>
</body>
</html>
`
