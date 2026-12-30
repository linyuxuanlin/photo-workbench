import {imageSize} from './image-header.mjs';
import {dimensions,recipe,geometry,transformRGBA,warnings,LIMITS} from './core.mjs';
const canvas=(w,h)=>{let c=document.createElement('canvas');c.width=w;c.height=h;return c};const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');
export async function decode(file){if(!(file instanceof Blob)||!file.size||file.size>LIMITS.fileBytes||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('JPEG/PNG/WebP, max 30 MB per file.');dimensions(...imageSize(new Uint8Array(await file.arrayBuffer())));let image=await createImageBitmap(file,{imageOrientation:'from-image',colorSpaceConversion:'default'});try{dimensions(image.width,image.height);return image}catch(e){image.close();throw e}}
const blob=(c,format,q)=>new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(Error('Image encode failed')),format==='png'?'image/png':'image/jpeg',q));
export async function process(file,input,{preview=false}={}){let r=recipe(input),im=await decode(file),c,rot;try{let scale=preview?Math.min(1,1000/Math.max(im.width,im.height)):1,w=Math.max(1,Math.round(im.width*scale)),h=Math.max(1,Math.round(im.height*scale));let g=geometry(w,h,r);rot=canvas(g.rw,g.rh);let rc=rot.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});rc.translate(g.rw/2,g.rh/2);rc.rotate(r.rotate*Math.PI/180);rc.drawImage(im,-w/2,-h/2,w,h);c=canvas(g.width,g.height);let dc=c.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});if(r.format==='jpeg'){dc.fillStyle='#fff';dc.fillRect(0,0,c.width,c.height)}dc.drawImage(rot,g.x,g.y,g.width,g.height,0,0,g.width,g.height);rot.width=rot.height=1;let pix=dc.getImageData(0,0,c.width,c.height),m=transformRGBA(pix.data,r);dc.putImageData(pix,0,0);let outputBlob=await blob(c,r.format,r.quality);let report={source:file.name,original:{width:im.width,height:im.height,bytes:file.size,format:file.type},output:{width:c.width,height:c.height,bytes:outputBlob.size,format:r.format},recipe:r,...m};if(!preview){report.originalSha256=await hash(file);report.outputSha256=await hash(outputBlob);report.warnings=warnings(report)}return {blob:outputBlob,report}}finally{im.close();if(c)c.width=c.height=1;if(rot)rot.width=rot.height=1}}
export async function thumbnail(file,max=300){let im=await decode(file),c;try{let scale=Math.min(1,max/Math.max(im.width,im.height));c=canvas(Math.max(1,Math.round(im.width*scale)),Math.max(1,Math.round(im.height*scale)));c.getContext('2d').drawImage(im,0,0,c.width,c.height);return {blob:await blob(c,'png',.85),width:im.width,height:im.height}}finally{im.close();if(c)c.width=c.height=1}}

// Translate recognized messages for the UI. Delivery reports use fixed reasons.
const messages = new Map([
  ['Could not process image. Check its format, size and integrity.', '图片处理失败，请检查文件格式、大小及完整性'],
  ['Could not calculate the source hash.', '无法计算原文件的 SHA-256'],
  ['JPEG/PNG/WebP, max 30 MB per file.', '请选择非空的 JPEG、PNG 或 WebP 图片，单张不超过 30 MB'],
  ['Unsupported/corrupt image header', '图片头损坏或格式不受支持'],
  ['Image exceeds 20 megapixels or is invalid', '图片尺寸无效或超过 2,000 万像素'],
  ['Animated PNG unsupported', '不支持 PNG 动画'],
  ['Animated WebP unsupported', '不支持 WebP 动画'],
  ['The source image could not be decoded.', '无法解码图片，请检查文件是否损坏'],
  ['The source image cannot be decoded.', '无法解码图片，请检查文件是否损坏'],
  ['Image encode failed', '图片编码失败'],
  ['Invalid recipe', '配方格式无效'],
  ['Invalid rotation or format', '旋转角度或输出格式无效']
])
export const errorText = message => messages.get(message) ?? message
