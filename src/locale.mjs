// Routes set the document language. No preference storage or network lookup.
export const locale = globalThis.document?.documentElement.lang === 'en' ? 'en' : 'zh-CN'
const photos = n => n + (n === 1 ? ' photo' : ' photos')
const copies = n => n + (n === 1 ? ' copy' : ' copies')

export function messages(language) {
  const en = language === 'en'
  const pick = (zh, english) => en ? english : zh
  return {
    fields: pick(
      { exposure: '曝光 EV', warmth: '冷暖', tint: '色偏', contrast: '对比度', saturation: '饱和度' },
      { exposure: 'Exposure (EV)', warmth: 'Warmth', tint: 'Tint', contrast: 'Contrast', saturation: 'Saturation' }
    ),
    demoEdited: pick('演示配方已调整', 'Demo edited'),
    demoActive: pick('演示配方生效中', 'Demo active'),
    recipeLarge: pick('配方文件过大', 'Recipe files must be 100,000 bytes or smaller.'),
    recipeEmpty: pick('缺少配方参数', 'The recipe has no settings.'),
    recipeLoaded: pick('已载入配方，请按需重新指定本机参考图。', 'Recipe loaded. Select a reference photo again if needed.'),
    recipeFailed: pick('无法读取配方，', 'Could not load the recipe. '),
    badJson: pick('JSON 格式无效', 'Check the JSON syntax.'),
    grid: pick('展开接触印样', 'Show contact sheet'),
    strip: pick('收起接触印样', 'Show filmstrip'),
    collapse: pick('收起', 'Hide'),
    expand: pick('展开', 'Show'),
    demoTag: pick('样片', 'Demo'),
    refTag: pick('参考', 'Ref'),
    skipTag: pick('跳过', 'Skipped'),
    count: n => en ? photos(n) : n + ' 张',
    localCount: n => en ? n + ' local' : '本机 ' + n + ' 张',
    demoCount: n => en ? n + (n === 1 ? ' demo' : ' demos') : '合成样片 ' + n + ' 张',
    full: pick('已达上限', 'Batch full'),
    private: pick('原图留在本机，不上传', 'Photos stay on this device'),
    synthetic: pick('合成样片', 'Synthetic demo'),
    local: pick('本机', 'Local'),
    skipped: pick('已跳过', 'Skipped'),
    isRef: pick('已设参考', 'Reference'),
    setRef: pick('设为参考', 'Set reference'),
    skip: pick('跳过此张', 'Skip'),
    skipHint: pick('仅从本次输出中排除，保留原图', 'Exclude this photo from export and keep it in the filmstrip'),
    restoreHint: pick('重新包含在本次输出中', 'Include this photo in the next export'),
    restore: pick('恢复交付', 'Include'),
    reference: pick('参考 · ', 'Reference · '),
    refHint: pick('参考图仅作记录，不自动匹配颜色', 'Only the reference filename is saved. No color matching.'),
    selection: (n, demos) => en
      ? photos(n) + ' to export' + (demos ? ' (including ' + demos + (demos === 1 ? ' demo)' : ' demos)') : '')
      : '交付 ' + n + ' 张' + (demos ? '（含 ' + demos + ' 张合成样片）' : ''),
    excluded: n => en ? n + (n === 1 ? ' demo excluded' : ' demos excluded') : '已排除 ' + n + ' 张合成样片',
    skippedLocal: n => en ? n + (n === 1 ? ' local photo skipped' : ' local photos skipped') : '跳过 ' + n + ' 张本机照片',
    scope: pick('同一配方将应用于整批照片', 'One recipe applies to the entire batch'),
    budget: pick('副本 + JSON / CSV 清单 · 新旧合计 ≤ 200 MB', 'Copies + JSON and CSV manifests · 200 MB total including the last export'),
    clearTitle: pick('清空任务？', 'Clear this session?'),
    clear: pick('清空任务', 'Clear session'),
    clearMessage: n => en
      ? 'Remove ' + photos(n) + ' and clear your selection, reference, recipe and last export? Originals and downloaded files will stay on your device.'
      : '清空任务中的 ' + n + ' 张照片？内存中的选片、参考图、配方和上次导出记录及副本都会丢失。原文件和已下载的文件不受影响。',
    demoMissing: pick('演示素材不可用', 'The demo images are unavailable.'),
    limit: pick('已达 60 张上限，其余文件未导入', 'Batch full. Files beyond the 60-photo limit were left out.'),
    reading: pick('正在本机读取 ', 'Reading on this device · '),
    unsupported: pick('不支持 HEIC / RAW，请在本机导出 JPEG 或 PNG 副本', 'HEIC, HEIF and RAW files are unsupported. Convert locally to JPEG or PNG first.'),

    pair: pick('构图已改变，使用并排对照', 'Framing changed. Comparing side by side.'),
    unaligned: pick('构图已改变，分割不可用，可切换到并排对照', 'Framing changed. Use Side by side to compare.'),
    splitDisabled: pick('旋转或裁切后请用并排对照', 'Use Side by side after rotating or cropping.'),
    shrink: pick('退出放大 (Esc)', 'Exit expanded view (Esc)'),
    enlarge: pick('放大灯箱', 'Expand viewer'),
    black: pick('暗端', 'Near black'),
    white: pick('亮端', 'Near white'),
    high: pick('通道高端', 'Any RGB ≥ 253'),
    loading: pick('正在预览…', 'Loading preview…'),
    updating: pick('正在更新…', 'Updating…'),
    preparing: pick('准备预览…', 'Preparing preview…'),
    ready: pick('预览已更新 · 缩略图长边 ≤ 1000 px', 'Preview updated · Long edge up to 1,000 px'),
    previewFailed: pick('预览失败', 'Preview failed'),
    errorSeparator: pick('，', '. '),

    stale: pick('照片、选片或配方已变更。下方下载仍是上次导出的版本。', 'The batch has changed. Downloads below still contain the last export.'),
    changed: pick('当前修改未导出 · 查看上次记录 ↓', 'Changes pending · View last export ↓'),
    incomplete: pick('上次导出未全部完成 · 查看记录 ↓', 'Export incomplete · Review results ↓'),
    latest: pick('查看上次导出 ↓', 'View last export ↓'),
    export: pick('生成交付包', 'Export batch'),
    again: pick('重新生成交付包', 'Export again'),
    empty: pick('尚未导出', 'No exports yet'),
    reportHint: pick('导出后可查看副本、文件名、尺寸和亮度端点变化。清单记录配方、原图与副本的 SHA-256 及完全重复文件。',
      'Export a batch to review copies, dimensions and changes in highlights. The JSON manifest lists the recipe, SHA-256 checksums and exact duplicates.'),
    labels: pick(
      { exported: '已导出', skipped: '已跳过', cancelled: '已取消', error: '失败' },
      { exported: 'Exported', skipped: 'Skipped', cancelled: 'Cancelled', error: 'Failed' }
    ),
    extra: (n, label) => en ? n + ' ' + label.toLowerCase() : label + ' ' + n + ' 张',
    outcome: pick(
      { complete: '全部成功', partial: '部分成功', failed: '未生成副本' },
      { complete: 'Export complete', partial: 'Partial export', failed: 'No copies exported' }
    ),
    last: pick('上次导出 ', ''),
    zip: (files, n) => en ? files + ' files in ZIP (' + copies(n) + ' + 2 manifests)' : 'ZIP 共 ' + files + ' 个文件（' + n + ' 张副本 + 2 份清单）',
    only: pick('仅清单，无副本', 'Manifests only'),
    ref: pick('参考图 ', 'Reference '),
    none: pick('未设', 'none'),
    rotation: pick('旋转 ', 'Rotation '),
    crop: pick('裁切 ', 'Crop '),
    columns: pick(['照片','状态','输出尺寸','亮端变化','检查提醒','副本'], ['Photo','Status','Output size','Near white','Checks','Copy']),
    sampleLabel: pick('（合成样片）', ' (synthetic demo)'),
    noWarnings: pick('无新增阈值提醒', 'No warnings'),
    download: pick('下载', 'Download'),
    size: (k, n) => en ? k + ' px (' + copies(n) + ')' : k + ' px × ' + n + ' 张',
    to: pick(' 至 ', ' to '),
    consistency: (sizes, range) => en
      ? 'Output sizes · ' + sizes.join(', ') + '. Near-white pixels · ' + range + '. These readings describe pixels and do not rate photo quality.'
      : '输出尺寸分组　' + sizes.join('、') + '。亮端比例范围 ' + range + '。端点仅作像素检查，不评定照片质量。',
    duplicates: n => en ? n + (n === 1 ? ' group' : ' groups') + ' of identical originals (matching SHA-256). All files kept.'
      : '完全重复原文件 ' + n + ' 组（SHA-256 相同），未自动删除。',
    current: pick('本次', ''),
    available: pick('。下方仍可下载上次导出。', ' Your last export is still available below.'),
    capacity: pick('新旧交付包合计超出 200 MB，本次未保存。请分批生成，或先下载并释放上次导出。',
      'Both exports together exceed 200 MB. Try a smaller batch or download and discard the last export first.'),
    noCopies: n => en ? 'No new copies saved.' + (n ? ' Cancelled ' + photos(n) + '.' : '') : '本次未生成副本' + (n ? '，已取消 ' + n + ' 张' : '') + '。',
    retained: pick('已保留上次导出。', ' Your last export is still available.'),
    details: pick('本次处理明细', 'Details of this attempt'),
    unsaved: pick('已处理，未保存', 'Processed but not saved'),
    cancelNote: pick('取消将在当前照片完成后生效', 'Cancellation takes effect after the current photo.'),
    replaceNote: pick('。部分成功的交付包也会替换上次导出。', ' Even a partial export replaces the last one.'),
    starting: pick('正在准备交付包', 'Preparing export…'),
    processing: pick('正在处理 ', 'Processing '),
    waiting: pick('正在完成上次下载，请稍候', 'Finishing the previous download…'),
    packing: pick('已处理完毕，等待上次 ZIP 打包完成', 'Processing complete. Waiting for the previous ZIP…'),
    failed: pick('本次交付失败，', 'Export failed. '),
    cancelling: pick('已请求取消，当前照片完成后停止', 'Stopping after the current photo…'),
    discardTitle: pick('释放上次导出？', 'Discard the last export?'),
    discard: pick('释放记录', 'Discard export'),
    discardMessage: n => en
      ? 'Remove ' + copies(n) + ' and the manifests from this session? You will lose access to these downloads. Your selection, recipe, originals and downloaded files will stay intact.'
      : '释放上次导出的 ' + n + ' 张副本和清单？释放后无法再下载该版本。当前选片、配方、原文件和已下载的文件不受影响。',
    zipFailed: pick('上次导出 ZIP 打包失败，', 'Could not create the ZIP. ')
  }
}

export const ui = messages(locale)

// Only human-readable diagnostics vary. Keep the core strings as the keys so
// the original route, CLI and MCP produce their existing reports verbatim.
const warnings = [
  ['新增高光亮度端点 > 1 个百分点', '亮端增加', 'Near-white pixels increased by more than 1 percentage point.', 'More near-white pixels'],
  ['新增暗部亮度端点 > 1 个百分点', '暗端增加', 'Near-black pixels increased by more than 1 percentage point.', 'More near-black pixels'],
  ['新增单通道高端点 > 3 个百分点', '通道高端增加', 'Pixels with any channel at 253 or higher increased by more than 3 percentage points.', 'More pixels near the channel limit'],
  ['短边不足 1000 px（提醒，非质量判定）', '短边不足', 'The shorter edge is under 1,000 px. This is a size check only.', 'Short edge under 1,000 px']
]
export function warningLabel(text, language) {
  const row = warnings.find(([zh, , en]) => text === zh || text === en)
  return row?.[language === 'en' ? 3 : 1] ?? text
}

const limits = {
  OUTPUT_LIMIT: 'The export exceeds 200 MB. Split the batch into smaller groups.',
  COMBINED_LIMIT: 'The previous and new exports together exceed 200 MB.'
}

export function localizeReport(report, language) {
  if (language === 'en') {
    for (const entry of report.entries) {
      if (entry.warnings) entry.warnings = entry.warnings.map(text => warnings.find(([zh]) => zh === text)?.[2] ?? text)
      if (Object.hasOwn(limits, entry.errorCode)) entry.error = limits[entry.errorCode]
    }
  }
  return report
}
