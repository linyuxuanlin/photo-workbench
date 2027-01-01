import { ui } from './locale.mjs'
import { thumbnail, process, errorText } from './browser.mjs'

const $ = id => document.getElementById(id)
const modes = document.querySelectorAll('[data-mode]')
const compare = $('comparison')
let mode = 'split', aligned = true, current, timer, geometry, version = 0

function selectMode(next) {
  mode = next
  const actual = !aligned && mode === 'split' ? 'pair' : mode
  compare.dataset.view = actual
  $('geometry-note').hidden = aligned
  $('geometry-note').textContent = aligned ? '' : actual === 'pair'
    ? ui.pair : ui.unaligned
  updateDivider()
  for (const button of modes) {
    button.setAttribute('aria-pressed', button.dataset.mode === actual)
    button.disabled = button.dataset.mode === 'split' && !aligned
    button.title = button.disabled ? ui.splitDisabled : ''
  }
}
for (const button of modes) button.onclick = () => selectMode(button.dataset.mode)
function updateDivider() {
  const percent = $('split-position').valueAsNumber
  $('split-position').setAttribute('aria-valuetext', percent + '%')
  const width = $('pair').clientWidth
  const split = compare.dataset.view === 'split'
  $('pair').style.setProperty('--pos', percent + '%')
  // Never draw a label over pixels from the other side of the wipe.
  document.querySelector('.before figcaption').hidden = split && width * percent / 100 < 76
  document.querySelector('.after figcaption').hidden = split && width * (100 - percent) / 100 < 94
}
$('split-position').oninput = updateDivider
new ResizeObserver(updateDivider).observe($('pair'))

function focus(active) {
  document.body.classList.toggle('focused', active)
  const label = active ? ui.shrink : ui.enlarge
  $('focus').title = label
  $('focus').setAttribute('aria-label', label)
  for (const node of document.querySelectorAll('header, #source, #recipe, #delivery, footer')) node.inert = active
}
$('focus').onclick = () => focus(!document.body.classList.contains('focused'))
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('focused')) focus(false)
})

function draw(metrics) {
  const canvas = $('histogram')
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  ctx.clearRect(0, 0, width, height)
  $('chart-empty').hidden = !!metrics
  $('metric-note').hidden = !metrics
  const fields = [[ui.black, 'blackPct'], [ui.white, 'whitePct'], [ui.high, 'channelHighPct']]
  $('metrics').replaceChildren(...fields.map(([name, key]) => {
    const span = document.createElement('span')
    const values = document.createElement('b')
    span.textContent = name
    values.textContent = metrics
      ? [metrics.before, metrics.after].map(m => m[key].toFixed(1) + '%').join(' → ')
      : '···'
    span.append(values)
    return span
  }))
  if (!metrics) return
  const max = Math.max(1, ...metrics.before.histogram, ...metrics.after.histogram)
  for (const [series, color, offset] of [[metrics.before, '#9697a2', 0], [metrics.after, '#bcafff', 3]]) {
    ctx.fillStyle = color
    series.histogram.forEach((count, i) => {
      const h = count / max * height
      ctx.fillRect(i * 8 + offset, height - h, 4, h)
    })
  }
}

function replaceImage(id, blob) {
  const img = $(id)
  if (img.src) URL.revokeObjectURL(img.src)
  if (blob) img.src = URL.createObjectURL(blob)
  else img.removeAttribute('src')
}

export function preview(item, preset) {
  const run = ++version
  clearTimeout(timer)
  const changed = item !== current
  current = item
  if (changed || !item) {
    replaceImage('original')
    replaceImage('edited')
    $('pair').hidden = true
    draw(null)
  }
  if (!item) {
    aligned = true
    $('preview-status').textContent = ''
    $('split-position').value = 50
    selectMode('split')
    return
  }
  const frame = preset.rotate + '/' + preset.crop
  if (frame !== geometry) $('pair').hidden = true
  aligned = !preset.rotate && !preset.crop
  selectMode(mode)
  $('loading').textContent = changed ? ui.loading : ui.updating
  $('preview-status').textContent = ui.preparing
  timer = setTimeout(async () => {
    try {
      const source = !$('original').src && await thumbnail(item.file, 1000)
      if (run !== version) return
      const result = await process(item.file, preset, { preview: true })
      if (run !== version) return
      if (source) replaceImage('original', source.blob)
      replaceImage('edited', result.blob)
      await Promise.all([$('original').decode(), $('edited').decode()])
      if (run !== version) return
      geometry = frame
      $('pair').style.setProperty('--ratio', item.width / item.height)
      draw(result.report)
      $('pair').hidden = false
      updateDivider()
      $('loading').textContent = ''
      $('preview-status').textContent = ui.ready
    } catch (err) {
      if (run !== version) return
      $('pair').hidden = true
      draw(null)
      $('loading').textContent = ui.previewFailed
      $('preview-status').textContent = ui.previewFailed + ui.errorSeparator + errorText(err.message)
    }
  }, changed ? 30 : 90)
}
