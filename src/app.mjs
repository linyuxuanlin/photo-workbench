import { DEFAULT, RANGES, basename, recipe, recipeDocument, LIMITS } from './core.mjs'
import { process, thumbnail, errorText } from './browser.mjs'
import { appendPhoto, deliver, signature } from './delivery.mjs'
import { preview } from './viewer.mjs'
import { locale, ui, warningLabel } from './locale.mjs'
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
const fields = ui.fields
for (const [id, title] of Object.entries(fields)) {
  const label = el('label', title, { for: id })
  const [min, max] = RANGES[id]
  label.append(el('output', '', { id: id + '-value', for: id }), el('input', '', {
    type: 'range', id, min, max, 'aria-label': title, step: id === 'exposure' ? .05 : 1, value: 0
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
    ? ui.demoEdited : ui.demoActive)
  for (const [key, v] of Object.entries(preset)) {
    $(key).value = v
    if (!$(key + '-value')) continue
    const sign = v > 0 ? '+' : ''
    status(key + '-value', key === 'quality' ? Math.round(v * 100) + '%' :
      key === 'crop' ? v + '%' : sign + (key === 'exposure' && Number(v.toFixed(2)) === v ? v.toFixed(2) : v))
    $(key).setAttribute('aria-valuetext', $(key + '-value').textContent)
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
  const data = { schema: 'photo-workbench/recipe-v1', reference: basename(reference?.file.name) || null, recipe: preset }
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
    if (file.size > 100000) throw Error(ui.recipeLarge)
    const json = JSON.parse(await file.text())
    const input = recipeDocument(json).recipe
    if (!Object.keys(json.recipe ?? json).length) throw Error(ui.recipeEmpty)
    setRecipe(input)
    reference = null
    status('recipe-status', ui.recipeLoaded)
  } catch (err) {
    status('recipe-status', ui.recipeFailed + (err instanceof SyntaxError ? ui.badJson : errorText(err.message)))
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
    $('grid-toggle').setAttribute('aria-label', ui.grid)
    $('grid-toggle').title = ui.grid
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
    const tags = [it.synthetic && mixed && ui.demoTag, reference === it && ui.refTag, it.skip && ui.skipTag].filter(Boolean)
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
  status('count', ui.count(items.length))
  const mix = [local && ui.localCount(local), samples && ui.demoCount(samples), items.length === LIMITS.files && ui.full].filter(Boolean).join(' · ')
  status('session-status', mix || ui.private)
  if (item) {
    const dims = item.width + ' × ' + item.height + ' px'
    status('name', item.file.name)
    $('name').title = item.file.name
    status('origin', (item.synthetic ? ui.synthetic : ui.local) + (item.skip ? ' · ' + ui.skipped : ''))
    $('origin').classList.toggle('sample', item.synthetic)
    status('position', two(selected + 1) + ' / ' + two(items.length))
    status('image-info', dims)
    const isRef = item === reference
    $('reference').setAttribute('aria-pressed', isRef)
    $('reference').querySelector('span').textContent = isRef ? ui.isRef : ui.setRef
    $('skip').setAttribute('aria-pressed', item.skip)
    status('skip', item.skip ? ui.restore : ui.skip)
    $('skip').title = item.skip ? ui.restoreHint : ui.skipHint
    status('ref-label', reference ? ui.reference + reference.file.name : ui.refHint)
    $('ref-label').title = $('ref-label').textContent
  }
  $('export').disabled = locked || !kept
  $('export').hidden = busy
  $('cancel').hidden = !busy
  const demoCount = samples - excluded
  const selection = [ui.selection(kept, demoCount)]
  if (excluded) selection.push(ui.excluded(excluded))
  if (skipped > excluded) selection.push(ui.skippedLocal(skipped - excluded))
  if (!busy) status('selection', item ? selection.join(' · ') : ui.scope)
  if (!busy) status('export-note', ui.budget)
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
  status('strip-toggle', open ? ui.collapse : ui.expand)
  strip.classList.toggle('collapsed', !open)
  if (open) showSelected()
}
$('strip-toggle').onclick = () => expandStrip(strip.classList.contains('collapsed'))
$('grid-toggle').onclick = () => {
  expandStrip(true)
  const expanded = strip.classList.toggle('grid')
  const label = expanded ? ui.strip : ui.grid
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
  if ((items.length || last) && !await confirmSession(ui.clearTitle, ui.clearMessage(items.length), ui.clear)) return
  if (busy || importing || packing) return
  clearResults()
  removeWhere(() => true)
  setRecipe(DEFAULT)
  $('import').focus()
}

async function samples() {
  return Promise.all([1,2,3].map(async n => {
    const response = await fetch('/demo/scene-' + n + '.jpg')
    if (!response.ok) throw Error(ui.demoMissing)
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
        errors.push(ui.limit)
        break
      }
      status('file-status', ui.reading + (i + 1) + ' / ' + files.length)
      try {
        if (/\.(heic|heif|raw|cr[23]|arw|nef|dng|raf|orf|rw2)$/i.test(file.name)) throw Error(ui.unsupported)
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
  const incomplete = last && last.report.outcome !== 'complete'
  $('stale').hidden = !stale
  status('stale', stale ? ui.stale : '')
  $('latest').hidden = !last
  $('latest').classList.toggle('changed', stale || !!incomplete)
  status('latest', stale ? ui.changed : incomplete ? ui.incomplete : ui.latest)
  $('history-count').hidden = !last
  status('history-count', last ? ui.count(last.copies.length) : '')
  $('export').querySelector('span').textContent = last ? ui.again : ui.export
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
  $('report').replaceChildren(el('p', ui.reportHint))
  status('progress', ui.empty)
  checkSnapshot()
}
function showReport({ report, copies, bytes, files }) {
  const { recipe: r, entries, consistency, duplicates, outcome, exported, total, skipped, failed, cancelled } = report
  const { labels } = ui
  const extras = [[skipped, ui.skipTag], [failed, labels.error], [cancelled, labels.cancelled]].map(([n,label]) =>
    n && ui.extra(n, label)).filter(Boolean)
  const summary = [ui.last + ui.outcome[outcome] + ' ' + exported + '/' + total, ...extras]
  if (copies.length) summary.push(ui.zip(files.length, copies.length), (bytes / 1048576).toFixed(2) + ' MB')
  else summary.push(ui.only)
  const snapshot = [
    new Date(report.generatedAt).toLocaleString(locale, { hour12: false }),
    ui.ref + (report.reference || ui.none), formatLabel(r),
    ...Object.keys(fields).map(k => fields[k] + ' ' + r[k]), ui.rotation + r.rotate + '°', ui.crop + r.crop + '%'
  ].join(' · ')
  const content = document.createDocumentFragment()
  const table = el('table'), head = el('thead'), tr = el('tr'), body = el('tbody')
  for (const title of ui.columns) tr.append(el('th', title))
  head.append(tr)
  for (const e of entries) {
    const row = el('tr'), cell = el('td')
    const values = [
      e.source + (e.synthetic ? ui.sampleLabel : ''), labels[e.status],
      e.output && e.output.width + ' × ' + e.output.height,
      e.after && e.before.whitePct.toFixed(2) + '% → ' + e.after.whitePct.toFixed(2) + '%',
      e.error ? errorText(e.error) : e.warnings?.length === 0 ? ui.noWarnings : ''
    ]
    values.forEach((value, i) => row.append(el('td', value, { 'data-label': ui.columns[i] })))
    if (e.warnings?.length) {
      const details = el('details')
      details.append(el('summary', e.warnings.map(w => warningLabel(w, locale)).join(' · ')), el('p', e.warnings.join(' / ')))
      row.lastChild.append(details)
    }
    if (e.status === 'error') row.className = 'error'
    const result = copies.find(f => f.name === e.name)
    if (result) {
      const button = el('button', ui.download, { 'aria-label': ui.download + ' ' + result.name })
      button.onclick = () => download(result.blob, result.name)
      cell.append(button)
    }
    row.append(cell)
    body.append(row)
  }
  table.append(head, body)
  content.append(table)
  if (copies.length) {
    const sizes = Object.entries(consistency.outputDimensions).map(([k, n]) => ui.size(k, n))
    const range = consistency.whiteEndpointPctRange.map(n => n.toFixed(2) + '%').join(ui.to)
    content.append(el('p', ui.consistency(sizes, range)))
  }
  if (duplicates.length) {
    content.append(el('p', ui.duplicates(duplicates.length)))
    for (const group of duplicates) content.append(el('p', group.files.join(' · ')))
  }
  $('report').replaceChildren(content)
  status('zip-status', '')
  status('progress', summary.join(' · '))
  status('snapshot', snapshot)
  $('snapshot').hidden = false
  $('report-note').hidden = false
  actions.hidden = false
  $('download-zip').disabled = !copies.length
  $('download-manifest').disabled = $('download-csv').disabled = false
}
function running(message) {
  status('selection', message)
  status('attempt', ui.current + message + (last ? ui.available : ''))
}
function keepPrevious({ retained, entries }) {
  const cancelledCount = entries.filter(e => e.status === 'cancelled').length
  const reason = retained === 'capacity' ? ui.capacity
    : ui.noCopies(cancelledCount)
  status('attempt', reason + ui.retained)
  const details = el('details')
  details.append(el('summary', ui.details))
  const labels = { ...ui.labels, exported: ui.unsaved }
  for (const e of entries) details.append(el('p', [e.source, labels[e.status], errorText(e.error)].filter(Boolean).join(' · ')))
  $('attempt').append(details)
}
$('export').onclick = async () => {
  if (busy || importing || !items.some(it => !it.skip)) return
  const key = signature(items, reference, preset)
  busy = true
  cancelled = false
  $('cancel').disabled = false
  status('export-note', ui.cancelNote + (last ? ui.replaceNote : ''))
  running(ui.starting)
  render()
  try {
    const result = await deliver(items, reference?.file.name, preset, {
      process, locale, previousBytes: last?.bytes ?? 0,
      stopped: () => cancelled,
      progress: async (i, name) => {
        running(ui.processing + (i + 1) + '/' + items.length + ' · ' + name)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    })
    if (result.retained) return keepPrevious(result)
    // Let an already requested ZIP finish against the old snapshot before swapping it out.
    if (packing) {
      $('cancel').disabled = true
      status('export-note', ui.waiting)
      running(ui.packing)
      await packing
    }
    showReport(result)
    last = { ...result, key }
    status('attempt', '')
  } catch (err) {
    status('attempt', ui.failed + errorText(err.message) + (last ? ui.retained : ''))
  } finally {
    busy = false
    render()
    if (document.activeElement === document.body) $('delivery').focus({ preventScroll: true })
    $('delivery').scrollIntoView({ block: 'start' })
  }
}
$('cancel').onclick = () => {
  cancelled = true
  $('cancel').disabled = true
  running(ui.cancelling)
}
$('release').onclick = async () => {
  if (!last || busy || importing || packing) return
  if (!await confirmSession(ui.discardTitle, ui.discardMessage(last.copies.length), ui.discard)) return
  if (!last || busy || importing || packing) return
  clearResults()
  render()
  $('delivery').focus({ preventScroll: true })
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
    .catch(err => status('zip-status', ui.zipFailed + errorText(err.message)))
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
