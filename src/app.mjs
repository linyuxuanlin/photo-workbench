import { DEFAULT, RANGES, recipe, LIMITS } from './core.mjs'
import { process, thumbnail, errorText } from './browser.mjs'
import { appendPhoto, deliver, signature } from './delivery.mjs'
import { preview } from './viewer.mjs'
import './style.css'

const $ = id => document.getElementById(id)
const status = (id, text) => { $(id).textContent = text }
function confirmSession(title, message, action) {
  const dialog = $('confirm-session')
  if (dialog.open) return Promise.resolve(false)
  status('confirm-title', title)
  status('confirm-message', message)
  status('confirm-ok', action)
  dialog.returnValue = ''
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true })
    dialog.showModal()
  })
}
function el(tag, text = '', attrs = {}) {
  const node = document.createElement(tag)
  node.textContent = text
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}
function download(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = el('a', '', { href: url, download: name, hidden: '' })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
const two = n => String(n).padStart(2, '0')
const strip = $('filmstrip')
let items = [], selected = -1, reference = null, nextId = 0
let preset = recipe(), last = null
let importing = false, busy = false, cancelled = false
let packing = null, demoActive = false
const demoRecipe = recipe({ exposure: .3, warmth: 8, contrast: 7 })

// Recipes apply to the entire included set. Navigation only changes the preview.
const fields = { exposure: '曝光 EV', warmth: '冷暖', tint: '色偏', contrast: '对比度', saturation: '饱和度' }
for (const [id, title] of Object.entries(fields)) {
  const label = el('label', title, { for: id })
  const [min, max] = RANGES[id]
  label.append(el('output', '', { id: id + '-value', for: id }), el('input', '', {
    type: 'range', id, min, max, step: id === 'exposure' ? .05 : 1, value: 0
  }))
  $('controls').append(label)
}
function formatLabel(r) {
  return r.format === 'png' ? 'PNG' : 'JPEG · ' + Math.round(r.quality * 100) + '%'
}
function setRecipe(value, fromDemo = false) {
  preset = recipe(value)
  demoActive = fromDemo
  $('demo-recipe').hidden = !demoActive
  status('demo-recipe', Object.keys(preset).some(k => preset[k] !== demoRecipe[k])
    ? '演示配方已调整' : '演示配方生效中')
  for (const [key, v] of Object.entries(preset)) {
    $(key).value = v
    if (!$(key + '-value')) continue
    const sign = v > 0 ? '+' : ''
    status(key + '-value', key === 'quality' ? Math.round(v * 100) + '%' :
      key === 'crop' ? v + '%' : sign + (key === 'exposure' && Number(v.toFixed(2)) === v ? v.toFixed(2) : v))
  }
  $('quality-label').hidden = preset.format !== 'jpeg'
  status('output-label', formatLabel(preset))
  status('recipe-status', '')
  preview(items[selected], preset)
  checkSnapshot()
}
for (const key of Object.keys(DEFAULT)) {
  $(key).oninput = () => setRecipe({ ...preset, [key]: key === 'format' ? $(key).value : Number($(key).value) }, demoActive)
}
$('reset-recipe').onclick = () => setRecipe(DEFAULT)
$('save-recipe').onclick = () => {
  const data = { schema: 'photo-workbench/recipe-v1', reference: reference?.file.name || null, recipe: preset }
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'photo-recipe.json')
}
$('load-recipe').onclick = () => $('recipe-file').click()
$('recipe-file').onchange = async e => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file || importing || busy) return
  importing = true
  render()
  try {
    if (file.size > 100000) throw Error('配方文件过大')
    const json = JSON.parse(await file.text())
    const input = json?.recipe ?? json
    if (!Object.keys(DEFAULT).some(k => Object.hasOwn(input, k))) throw Error('缺少配方参数')
    setRecipe(input)
    reference = null
    status('recipe-status', '已载入配方，请按需重新指定本机参考图。')
  } catch (err) {
    status('recipe-status', '无法读取配方，' + errorText(err.message))
  } finally {
    importing = false
    render()
  }
}

function showSelected() {
  const button = strip.children[selected]
  if (!button) return
  const a = button.getBoundingClientRect(), b = strip.getBoundingClientRect()
  if (a.left < b.left || a.right > b.right) strip.scrollLeft += a.left - b.left - (b.width - a.width) / 2
  if (a.top < b.top || a.bottom > b.bottom) strip.scrollTop += a.top - b.top - (b.height - a.height) / 2
}
function renderStrip() {
  if (!items.length) {
    expandStrip(true)
    strip.classList.remove('grid')
    $('grid-toggle').setAttribute('aria-pressed', 'false')
    $('grid-toggle').setAttribute('aria-label', '展开接触印样')
    $('grid-toggle').title = '展开接触印样'
    strip.replaceChildren(...Array.from({ length: 18 }, (_, i) => {
      const slot = el('div', '', { class: 'slot', 'aria-hidden': true })
      slot.append(el('span', two(i + 1)))
      return slot
    }))
    return
  }
  const mixed = items.some(it => it.synthetic) && items.some(it => !it.synthetic)
  const buttons = items.map((it, i) => {
    const name = it.file.name
    const tags = [it.synthetic && mixed && '样片', reference === it && '参考', it.skip && '跳过'].filter(Boolean)
    let button = strip.children[i]
    if (button?.dataset.id !== String(it.id)) {
      button = el('button', '', { 'data-id': it.id, title: name })
      button.append(el('img', '', { src: it.url, alt: '' }), el('span', two(i + 1)))
      button.onclick = () => select(i)
    }
    button.setAttribute('aria-label', [name, ...tags].join(' · '))
    button.setAttribute('aria-pressed', i === selected)
    button.dataset.skip = it.skip
    button.querySelector('b')?.remove()
    if (tags.length) button.append(el('b', tags.join(' · ')))
    return button
  })
  if (strip.children.length !== buttons.length || buttons.some((b, i) => strip.children[i] !== b)) strip.replaceChildren(...buttons)
  showSelected()
}
function render() {
  const item = items[selected], locked = busy || importing
  const samples = items.filter(it => it.synthetic).length
  const excluded = items.filter(it => it.synthetic && it.skip).length
  const local = items.length - samples
  const skipped = items.filter(it => it.skip).length
  const kept = items.length - skipped
  for (const id of ['files', 'demo', 'import', 'add', 'recipe-file', 'load-recipe', 'save-recipe', 'reset-recipe', ...Object.keys(DEFAULT)]) $(id).disabled = locked
  for (const id of ['reference', 'skip', 'remove', 'remove-demo', 'include-demo']) $(id).disabled = locked || !item
  for (const id of ['comparison','viewer-tools','viewer-foot','strip-meta','grid-toggle','strip-toggle','add']) $(id).hidden = !item
  $('empty').hidden = !!item
  $('reset').hidden = !item && !last
  $('reset').disabled = $('release').disabled = locked || !!packing
  $('remove-demo').hidden = !local || !samples
  $('include-demo').hidden = !excluded
  $('add').disabled = locked || items.length >= LIMITS.files
  $('prev').disabled = selected <= 0
  $('next').disabled = selected >= items.length - 1
  status('count', items.length + ' 张')
  const mix = [local && '本机 ' + local + ' 张', samples && '合成样片 ' + samples + ' 张', items.length === LIMITS.files && '已达上限'].filter(Boolean).join(' · ')
  status('session-status', mix || '原图留在本机，不上传')
  if (item) {
    const dims = item.width + ' × ' + item.height + ' px'
    status('name', item.file.name)
    $('name').title = item.file.name
    status('origin', (item.synthetic ? '合成样片' : '本机') + (item.skip ? ' · 已跳过' : ''))
    $('origin').classList.toggle('sample', item.synthetic)
    status('position', two(selected + 1) + ' / ' + two(items.length))
    status('image-info', dims)
    const isRef = item === reference
    $('reference').setAttribute('aria-pressed', isRef)
    $('reference').querySelector('span').textContent = isRef ? '已设参考' : '设为参考'
    $('skip').setAttribute('aria-pressed', item.skip)
    status('skip', item.skip ? '恢复交付' : '跳过此张')
    status('ref-label', reference ? '参考 · ' + reference.file.name : '参考图仅作记录，不自动匹配颜色')
    $('ref-label').title = $('ref-label').textContent
  }
  $('export').disabled = locked || !kept
  $('export').hidden = busy
  $('cancel').hidden = !busy
  const demoCount = samples - excluded
  const selection = ['交付 ' + kept + ' 张' + (demoCount ? '（含 ' + demoCount + ' 张合成样片）' : '')]
  if (excluded) selection.push('已排除 ' + excluded + ' 张合成样片')
  if (skipped > excluded) selection.push('跳过 ' + (skipped - excluded) + ' 张本机照片')
  if (!busy) status('selection', item ? selection.join(' · ') : '同一配方将应用于整批照片')
  if (!busy) status('export-note', '副本 + JSON / CSV 清单 · 新旧合计 ≤ 200 MB')
  renderStrip()
  checkSnapshot()
}

function select(i) {
  if (!items[i] || i === selected) return
  selected = i
  render()
  preview(items[i], preset)
}
$('prev').onclick = () => select(selected - 1)
$('next').onclick = () => select(selected + 1)
document.addEventListener('keydown', event => {
  if ($('confirm-session').open || event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input,select,textarea')) return
  if (!items.length || !['ArrowLeft','ArrowRight'].includes(event.key)) return
  event.preventDefault()
  select(selected + (event.key === 'ArrowLeft' ? -1 : 1))
  if (strip.contains(document.activeElement)) strip.children[selected].focus({ preventScroll: true })
})
function expandStrip(open) {
  $('strip-toggle').setAttribute('aria-expanded', open)
  status('strip-toggle', open ? '收起' : '展开')
  strip.classList.toggle('collapsed', !open)
  if (open) showSelected()
}
$('strip-toggle').onclick = () => expandStrip(strip.classList.contains('collapsed'))
$('grid-toggle').onclick = () => {
  expandStrip(true)
  const expanded = strip.classList.toggle('grid')
  const label = expanded ? '收起接触印样' : '展开接触印样'
  $('grid-toggle').setAttribute('aria-pressed', expanded)
  $('grid-toggle').setAttribute('aria-label', label)
  $('grid-toggle').title = label
  showSelected()
}
$('reference').onclick = () => {
  reference = reference === items[selected] ? null : items[selected]
  render()
}
$('skip').onclick = () => {
  const it = items[selected]
  it.skip = !it.skip
  render()
}
function removeWhere(remove) {
  if (busy || importing) return
  const current = items[selected]
  items = items.filter(it => {
    if (!remove(it)) return true
    URL.revokeObjectURL(it.url)
    if (reference === it) reference = null
    return false
  })
  selected = items.includes(current) ? items.indexOf(current) : Math.min(selected, items.length - 1)
  status('file-status', '')
  render()
  preview(items[selected], preset)
}
$('remove').onclick = () => removeWhere(it => it === items[selected])
$('remove-demo').onclick = () => removeWhere(it => it.synthetic)
$('include-demo').onclick = () => {
  for (const it of items) if (it.synthetic) it.skip = false
  render()
}
$('reset').onclick = async () => {
  if (busy || importing || packing) return
  if ((items.length || last) && !await confirmSession('清空任务？', '清空任务中的 ' + items.length + ' 张照片？内存中的选片、参考图、配方和上次导出记录及副本都会丢失。原文件和已下载的文件不受影响。', '清空任务')) return
  if (busy || importing || packing) return
  clearResults()
  removeWhere(() => true)
  setRecipe(DEFAULT)
}

async function samples() {
  return Promise.all([1,2,3].map(async n => {
    const response = await fetch('/demo/scene-' + n + '.jpg')
    if (!response.ok) throw Error('演示素材不可用')
    return new File([await response.blob()], 'SYNTHETIC-scene-' + n + '.jpg', { type: 'image/jpeg' })
  }))
}
async function addFiles(files, synthetic = false) {
  if (busy || importing) return
  importing = true
  render()
  const errors = [], prior = items.length
  try {
    if (synthetic) files = await samples()
    for (const [i, file] of files.entries()) {
      if (items.length >= LIMITS.files) {
        errors.push('已达 60 张上限，其余文件未导入')
        break
      }
      status('file-status', '正在本机读取 ' + (i + 1) + ' / ' + files.length)
      try {
        if (/\.(heic|heif|raw|cr[23]|arw|nef|dng|raf|orf|rw2)$/i.test(file.name)) throw Error('不支持 HEIC / RAW，请在本机导出 JPEG 或 PNG 副本')
        const { blob, width, height } = await thumbnail(file)
        appendPhoto(items, { id: ++nextId, file, url: URL.createObjectURL(blob), width, height, synthetic, skip: false })
      } catch (err) {
        errors.push(file.name + ' · ' + errorText(err.message))
      }
    }
    if (items.length > prior) {
      selected = prior
      if (synthetic) reference = items[selected]
      expandStrip(true)
    }
  } catch (err) {
    errors.push(errorText(err.message))
  } finally {
    importing = false
    status('file-status', errors.join(' / '))
    render()
    if (synthetic && items.length > prior) setRecipe(demoRecipe, true)
    else preview(items[selected], preset)
  }
}
$('import').onclick = $('add').onclick = () => $('files').click()
$('files').onchange = e => {
  const files = [...e.target.files]
  e.target.value = ''
  if (files.length) addFiles(files)
}
$('demo').onclick = () => addFiles([], true)
window.addEventListener('dragover', e => e.preventDefault())
window.addEventListener('drop', e => e.preventDefault())
$('drop').ondragover = e => {
  e.preventDefault()
  if (!busy && !importing) $('drop').classList.add('drag')
}
$('drop').ondragleave = e => {
  if (!$('drop').contains(e.relatedTarget)) $('drop').classList.remove('drag')
}
$('drop').ondrop = e => {
  e.preventDefault()
  $('drop').classList.remove('drag')
  if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files])
}

// The controls describe the working set. All downloads use the frozen delivery.
const actions = document.querySelector('.delivery-actions')
function checkSnapshot() {
  const stale = !!last && last.key !== signature(items, reference, preset)
  const incomplete = last?.report.entries.some(e => e.status === 'cancelled' || e.status === 'error')
  $('stale').hidden = !stale
  status('stale', stale ? '照片、选片或配方已变更。下方下载仍是上次导出的版本。' : '')
  $('latest').hidden = !last
  $('latest').classList.toggle('changed', stale || !!incomplete)
  status('latest', stale ? '当前修改未导出 · 查看上次记录 ↓' : incomplete ? '上次导出未全部完成 · 查看记录 ↓' : '查看上次导出 ↓')
  $('history-count').hidden = !last
  status('history-count', last ? last.copies.length + ' 张' : '')
  $('export').querySelector('span').textContent = last ? '重新生成交付包' : '生成交付包'
}
function clearResults() {
  last = null
  actions.hidden = true
  $('snapshot').hidden = true
  $('report-note').hidden = true
  status('snapshot', '')
  status('attempt', '')
  status('zip-status', '')
  for (const id of ['download-zip','download-manifest','download-csv']) $(id).disabled = true
  $('report').replaceChildren(el('p', '导出后可查看副本、文件名、尺寸和亮度端点变化。清单记录配方、原图与副本的 SHA-256 及完全重复文件。'))
  status('progress', '尚未导出')
  checkSnapshot()
}
const warningLabels = new Map([
  ['新增高光亮度端点 > 1 个百分点', '亮端增加'],
  ['新增暗部亮度端点 > 1 个百分点', '暗端增加'],
  ['新增单通道高端点 > 3 个百分点', '通道高端增加'],
  ['短边不足 1000 px（提醒，非质量判定）', '短边不足']
])
function showReport({ report, copies, bytes, files }) {
  const { recipe: r, entries, consistency, duplicates } = report
  const count = type => entries.filter(e => e.status === type).length
  const extras = [['skipped','跳过'],['error','失败'],['cancelled','已取消']].map(([type,label]) =>
    count(type) && label + ' ' + count(type) + ' 张').filter(Boolean)
  const expected = entries.length - count('skipped')
  const outcome = !copies.length ? '未生成副本' : copies.length < expected ? '部分成功' : '全部成功'
  const summary = ['上次导出 ' + outcome + ' ' + copies.length + '/' + expected, ...extras]
  if (copies.length) summary.push('ZIP 共 ' + files.length + ' 个文件（' + copies.length + ' 张副本 + 2 份清单）', (bytes / 1048576).toFixed(2) + ' MB')
  else summary.push('仅清单，无副本')
  const snapshot = [
    new Date(report.generatedAt).toLocaleString('zh-CN', { hour12: false }),
    '参考图 ' + (report.reference || '未设'), formatLabel(r),
    ...Object.keys(fields).map(k => fields[k] + ' ' + r[k]), '旋转 ' + r.rotate + '°', '裁切 ' + r.crop + '%'
  ].join(' · ')
  const content = document.createDocumentFragment()
  const table = el('table'), head = el('thead'), tr = el('tr'), body = el('tbody')
  for (const title of ['照片','状态','输出尺寸','亮端变化','检查提醒','副本']) tr.append(el('th', title))
  head.append(tr)
  const labels = { exported: '已导出', skipped: '已跳过', cancelled: '已取消', error: '失败' }
  for (const e of entries) {
    const row = el('tr'), cell = el('td')
    const values = [
      e.source + (e.synthetic ? '（合成样片）' : ''), labels[e.status],
      e.output && e.output.width + ' × ' + e.output.height,
      e.after && e.before.whitePct.toFixed(2) + '% → ' + e.after.whitePct.toFixed(2) + '%',
      e.error ? errorText(e.error) : e.warnings?.length === 0 ? '无新增阈值提醒' : ''
    ]
    values.forEach(value => row.append(el('td', value)))
    if (e.warnings?.length) {
      const details = el('details')
      details.append(el('summary', e.warnings.map(w => warningLabels.get(w) ?? w).join(' · ')), el('p', e.warnings.join(' / ')))
      row.lastChild.append(details)
    }
    if (e.status === 'error') row.className = 'error'
    const result = copies.find(f => f.name === e.name)
    if (result) {
      const button = el('button', '下载', { 'aria-label': '下载 ' + result.name })
      button.onclick = () => download(result.blob, result.name)
      cell.append(button)
    }
    row.append(cell)
    body.append(row)
  }
  table.append(head, body)
  content.append(table)
  if (copies.length) {
    const sizes = Object.entries(consistency.outputDimensions).map(([k, n]) => k + ' px × ' + n + ' 张')
    const range = consistency.whiteEndpointPctRange.map(n => n.toFixed(2) + '%').join(' 至 ')
    content.append(el('p', '输出尺寸分组　' + sizes.join('、') + '。亮端比例范围 ' + range + '。端点仅作像素检查，不评定照片质量。'))
  }
  if (duplicates.length) {
    content.append(el('p', '完全重复原文件 ' + duplicates.length + ' 组（SHA-256 相同），未自动删除。'))
    for (const group of duplicates) content.append(el('p', group.files.join(' · ')))
  }
  $('report').replaceChildren(content)
  status('progress', summary.join(' · '))
  status('snapshot', snapshot)
  $('snapshot').hidden = false
  $('report-note').hidden = !copies.length
  actions.hidden = false
  $('download-zip').disabled = !copies.length
  $('download-manifest').disabled = $('download-csv').disabled = false
}
function running(message) {
  status('selection', message)
  status('attempt', '本次' + message + (last ? '。下方仍可下载上次导出。' : ''))
}
function keepPrevious({ retained, entries }) {
  const cancelledCount = entries.filter(e => e.status === 'cancelled').length
  const reason = retained === 'capacity' ? '新旧交付包合计超出 200 MB，本次未保存。请分批生成，或先下载并释放上次导出。'
    : '本次未生成副本' + (cancelledCount ? '，已取消 ' + cancelledCount + ' 张' : '') + '。'
  status('attempt', reason + '已保留上次导出。')
  const details = el('details')
  details.append(el('summary', '本次处理明细'))
  const labels = { exported: '已处理，未保存', skipped: '已跳过', cancelled: '已取消', error: '失败' }
  for (const e of entries) details.append(el('p', [e.source, labels[e.status], errorText(e.error)].filter(Boolean).join(' · ')))
  $('attempt').append(details)
}
$('export').onclick = async () => {
  if (busy || importing || !items.some(it => !it.skip)) return
  const key = signature(items, reference, preset)
  busy = true
  cancelled = false
  $('cancel').disabled = false
  status('export-note', '取消将在当前照片完成后生效' + (last ? '。部分成功的交付包也会替换上次导出。' : ''))
  running('正在准备交付包')
  render()
  try {
    const result = await deliver(items, reference?.file.name, preset, {
      process, previousBytes: last?.bytes ?? 0,
      stopped: () => cancelled,
      progress: async (i, name) => {
        running('正在处理 ' + (i + 1) + '/' + items.length + ' · ' + name)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    })
    if (result.retained) return keepPrevious(result)
    // Let an already requested ZIP finish against the old snapshot before swapping it out.
    if (packing) {
      $('cancel').disabled = true
      status('export-note', '正在完成上次下载，请稍候')
      running('已处理完毕，等待上次 ZIP 打包完成')
      await packing
    }
    showReport(result)
    last = { ...result, key }
    status('attempt', '')
  } catch (err) {
    status('attempt', '本次交付失败，' + errorText(err.message) + (last ? '。已保留上次导出。' : ''))
  } finally {
    busy = false
    render()
    $('delivery').scrollIntoView({ block: 'start' })
  }
}
$('cancel').onclick = () => {
  cancelled = true
  $('cancel').disabled = true
  running('已请求取消，当前照片完成后停止')
}
$('release').onclick = async () => {
  if (!last || busy || importing || packing) return
  if (!await confirmSession('释放上次导出？', '释放上次导出的 ' + last.copies.length + ' 张副本和清单？释放后无法再下载该版本。当前选片、配方、原文件和已下载的文件不受影响。', '释放记录')) return
  if (!last || busy || importing || packing) return
  clearResults()
  render()
}
$('download-manifest').onclick = () => download(last.json, 'manifest.json')
$('download-csv').onclick = () => download(last.sheet, 'delivery.csv')
$('download-zip').onclick = () => {
  if (packing || !last) return
  const snapshot = last
  $('download-zip').disabled = $('reset').disabled = $('release').disabled = true
  status('zip-status', '')
  packing = snapshot.archive()
    .then(data => download(data, 'photo-delivery.zip'))
    .catch(err => status('zip-status', '上次导出 ZIP 打包失败，' + errorText(err.message)))
    .finally(() => {
      packing = null
      $('download-zip').disabled = false
      $('reset').disabled = $('release').disabled = busy || importing
    })
}
if (matchMedia('(max-width:640px)').matches) $('scope').open = false
clearResults()
render()
setRecipe(DEFAULT)
