export const LIMITS={files:60,fileBytes:30*1024*1024,pixels:20_000_000,outputBytes:200*1024*1024};
export const DEFAULT={exposure:0,warmth:0,tint:0,contrast:0,saturation:0,rotate:0,crop:0,format:'jpeg',quality:0.92};
export const RANGES={exposure:[-2,2],warmth:[-30,30],tint:[-20,20],contrast:[-40,40],saturation:[-50,50],crop:[0,20],quality:[.5,1]};
export function recipe(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !Object.hasOwn(DEFAULT, key))) throw Error('Invalid recipe')
  const r = { ...DEFAULT, ...input }
  for (const [key, [lo, hi]] of Object.entries(RANGES)) {
    if (!Number.isFinite(r[key]) || r[key] < lo || r[key] > hi) throw Error(`Invalid ${key}: ${lo} to ${hi}`)
  }
  if (![0, 90, 180, 270].includes(r.rotate) || !['jpeg', 'png'].includes(r.format)) {
    throw Error('Invalid rotation or format')
  }
  return r
}

// Accept a flat recipe (including legacy reference metadata) or a saved recipe.
export function recipeDocument(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid recipe')
  const { reference = null, ...fields } = value
  if (reference !== null && typeof reference !== 'string') throw Error('Invalid recipe')
  if (!Object.hasOwn(fields, 'recipe')) {
    if (!Object.keys(fields).length && 'reference' in value) throw Error('Invalid recipe')
    return { recipe: recipe(fields), reference }
  }
  const { schema, recipe: params, ...extra } = fields
  if (schema === 'photo-workbench/v1' && Array.isArray(extra.entries)) {
    return { recipe: recipe(params), reference }
  }
  if ((schema !== undefined && schema !== 'photo-workbench/recipe-v1') || Object.keys(extra).length) {
    throw Error('Invalid recipe')
  }
  return { recipe: recipe(params), reference }
}
export function dimensions(w,h){if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>LIMITS.pixels)throw Error('Image exceeds 20 megapixels or is invalid');return {w,h}}
export function geometry(w,h,r){dimensions(w,h);r=recipe(r);const rw=r.rotate%180?h:w,rh=r.rotate%180?w:h;const x=Math.min(Math.floor(rw*r.crop/200),Math.floor((rw-1)/2)),y=Math.min(Math.floor(rh*r.crop/200),Math.floor((rh-1)/2));return {rw,rh,x,y,width:rw-2*x,height:rh-2*y}}
const clamp=x=>Math.min(1,Math.max(0,x));const lin=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;const srgb=x=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
export function pixelTransform(r){r=recipe(r);const ev=2**r.exposure,tw=r.warmth/100,ti=r.tint/100, gains=[ev*2**tw,ev*2**(-ti),ev*2**(-tw)],c=1+r.contrast/100,s=1+r.saturation/100;const luts=gains.map(g=>Float64Array.from({length:256},(_,n)=>(srgb(lin(n/255)*g)-.5)*c+.5));return (a,b,d)=>{const x=luts[0][a],y=luts[1][b],z=luts[2][d],l=.2126*x+.7152*y+.0722*z;return[Math.round(clamp(l+(x-l)*s)*255),Math.round(clamp(l+(y-l)*s)*255),Math.round(clamp(l+(z-l)*s)*255)]}}
export function metrics(){return {histogram:Array(64).fill(0),pixels:0,black:0,white:0,channelHigh:0,channelLow:0,mean:0}}
export function accumulate(m,r,g,b,a){if(a===0)return;let y=Math.round(.2126*r+.7152*g+.0722*b);m.histogram[Math.min(63,y>>2)]++;m.pixels++;m.mean+=y;if(y<=2)m.black++;if(y>=253)m.white++;if(Math.max(r,g,b)>=253)m.channelHigh++;if(Math.min(r,g,b)<=2)m.channelLow++}
export function summarize(m){const n=m.pixels||1;return {...m,mean:Math.round(m.mean/n*100)/100,blackPct:100*m.black/n,whitePct:100*m.white/n,channelHighPct:100*m.channelHigh/n,channelLowPct:100*m.channelLow/n}}
export function transformRGBA(data,r){if(data.length%4)throw Error('Expected RGBA');const tr=pixelTransform(r),before=metrics(),after=metrics();for(let i=0;i<data.length;i+=4){const [a,b,c,alpha]=[data[i],data[i+1],data[i+2],data[i+3]];accumulate(before,a,b,c,alpha);const [x,y,z]=tr(a,b,c);data[i]=x;data[i+1]=y;data[i+2]=z;accumulate(after,x,y,z,alpha)}return {before:summarize(before),after:summarize(after)}}
export function warnings(report){const w=[];if(report.after.whitePct>report.before.whitePct+1)w.push('新增高光亮度端点 > 1 个百分点');if(report.after.blackPct>report.before.blackPct+1)w.push('新增暗部亮度端点 > 1 个百分点');if(report.after.channelHighPct>report.before.channelHighPct+3)w.push('新增单通道高端点 > 3 个百分点');if(report.output.width<1000||report.output.height<1000)w.push('短边不足 1000 px（提醒，非质量判定）');return w}
export function safeName(value) {
  const clean = value.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^\.+/, '')
  return Array.from(clean).slice(0, 100).join('') || 'image'
}
// Reports may be shared across platforms. Treat both path separators as private.
export function basename(value) {
  return typeof value === 'string' ? value.split(/[\\/]/).pop() : ''
}
const utf8 = new TextEncoder()
export function outputName(original, n, format) {
  const prefix = String(n + 1).padStart(3, '0') + '-'
  const suffix = format === 'jpeg' ? '.jpg' : '.png'
  const stem = safeName(basename(original).replace(/\.[^.]+$/, ''))
  // Both fixed parts are ASCII. encodeInto consumes only complete code points.
  const budget = new Uint8Array(255 - prefix.length - suffix.length)
  const { read } = utf8.encodeInto(stem, budget)
  return prefix + stem.slice(0, read) + suffix
}

const reasons = {
  INPUT_NOT_FOUND: 'Input file not found.',
  INPUT_CHANGED: 'Input file changed after preflight.',
  INPUT_OUTPUT_ALIAS: 'Input file aliases an output.',
  INPUT_UNREADABLE: 'Could not read input file.',
  IMAGE_PROCESSING_FAILED: 'Could not process image. Check its format, size and integrity.',
  IMAGE_ENCODE_FAILED: 'Image encode failed',
  OUTPUT_EXISTS: 'Output file already exists. Choose a new output directory.',
  OUTPUT_WRITE_FAILED: 'Could not write output file.',
  HASH_FAILED: 'Could not calculate the source hash.',
  OUTPUT_LIMIT: '交付包超过 200 MB 上限，请分批导出',
  COMBINED_LIMIT: '新旧交付包合计超过 200 MB 上限'
}

function failure(errorCode) {
  if (typeof errorCode !== 'string' || !Object.hasOwn(reasons, errorCode)) errorCode = 'IMAGE_PROCESSING_FAILED'
  return { errorCode, error: reasons[errorCode] }
}

export function manifest(entries, reference, params) {
  entries = entries.map(e => ({
    ...e, source: basename(e.source),
    ...(e.status === 'error' || e.error || e.errorCode ? failure(e.errorCode) : {})
  }))
  const count = status => entries.filter(e => e.status === status).length
  const skipped = count('skipped'), cancelled = count('cancelled')
  const total = entries.length - skipped, exported = count('exported'), failed = count('error')
  const outcome = !exported ? 'failed' : exported === total ? 'complete' : 'partial'

  const hashes = {}, sizes = {}
  for (const e of entries) if (e.originalSha256) (hashes[e.originalSha256] ??= []).push(e.source)
  const ok = entries.filter(e => e.status === 'exported' && e.after)
  for (const e of ok) {
    const k = e.output.width + '×' + e.output.height
    sizes[k] = (sizes[k] || 0) + 1
  }
  const range = k => ok.length ? [Math.min(...ok.map(e => e.after[k])), Math.max(...ok.map(e => e.after[k]))] : null
  return {
    schema: 'photo-workbench/v1', outcome, total, exported, failed, skipped, cancelled,
    consistency: {
      outputDimensions: sizes, lumaMeanRange: range('mean'), whiteEndpointPctRange: range('whitePct'),
      note: 'Different scenes can legitimately have different statistics; these ranges are not color calibration or quality scores.'
    },
    generatedAt: new Date().toISOString(), reference: basename(reference) || null, recipe: recipe(params),
    notes: [
      'Global deterministic edits in decoded sRGB; no generated or local retouching.',
      'Metrics are encoded pixel endpoint diagnostics, not calibrated color accuracy or RAW recovery.',
      'Original EXIF and ICC profiles are not retained. Filenames, hashes and visible details may be sensitive.',
      'JPEG encoding may change pixel metrics slightly. Original files were not overwritten.'
    ],
    duplicates: Object.entries(hashes).filter(([,v]) => v.length > 1).map(([sha256,files]) => ({ sha256, files })),
    entries
  }
}
