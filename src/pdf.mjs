import { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFString, PDFHexString, rgb, StandardFonts } from "pdf-lib";
export const name = PDFName.of;
export const buf = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
export function sameBytes(a,b) {
  if(a.length!==b.length) return false;
  for(let i=0;i<a.length;i++) if(a[i]!==b[i]) return false;
  return true;
}
export function colorRGB(hex) {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "214ecf";
  return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255);
}
const finite = n => Number.isFinite(n);
const fmt = n => Number(n.toFixed(4)).toString();
const nums = a => a.map(fmt).join(" ");
const clamp = (x,a,b)=>Math.max(a,Math.min(b,x));
export const pressureWidth = (width, p) => width * (0.35 + 1.15 * clamp(p ?? .5,0,1));
export function strokePoints(points) {
  const out = points.filter(p=>finite(p.x)&&finite(p.y)).map(p=>({x:p.x,y:p.y,p:clamp(finite(p.p)?p.p:.5,0,1)}));
  if(out.length===1) out.push({...out[0],x:out[0].x+.025});
  return out;
}
function ensureAnnots(doc,page) {
  let a=page.node.lookupMaybe(name("Annots"),PDFArray);
  if(!a) { a=doc.context.obj([]); page.node.set(name("Annots"),a); }
  return a;
}
function addAnnot(doc,page,dict) {
  const ref=doc.context.register(dict);
  ensureAnnots(doc,page).push(ref);
  return ref;
}
export function addInk(doc,page,stroke) {
  const points=strokePoints(stroke.points);
  if(points.length<2) return null;
  const width=clamp(Number(stroke.width)||2,.25,80);
  const opacity=stroke.highlight ? .28 : 1;
  const c=colorRGB(stroke.color);
  const pad=width*1.6+2;
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const p of points){x0=Math.min(x0,p.x);y0=Math.min(y0,p.y);x1=Math.max(x1,p.x);y1=Math.max(y1,p.y);}
  x0-=pad;y0-=pad;x1+=pad;y1+=pad;
  const xy=p=>nums([p.x-x0,p.y-y0]);
  let ops="q /GS0 gs "+nums(c)+" RG 1 J 1 j ";
  if(stroke.highlight) {
    ops+=fmt(width)+" w "+xy(points[0])+" m "+points.slice(1).map(p=>xy(p)+" l").join(" ")+" S ";
  } else {
    for(let i=1;i<points.length;i++) {
      ops+=fmt(pressureWidth(width,(points[i-1].p+points[i].p)/2))+" w "+xy(points[i-1])+" m "+xy(points[i])+" l S ";
    }
  }
  ops+="Q";
  const ctx=doc.context;
  const appearance=ctx.register(ctx.flateStream(ops,{
    Type:"XObject",Subtype:"Form",FormType:1,BBox:[0,0,x1-x0,y1-y0],
    Resources:{ExtGState:{GS0:{Type:"ExtGState",CA:opacity,ca:opacity}}}
  }));
  const dict=ctx.obj({
    Type:"Annot",Subtype:"Ink",P:page.ref,Rect:[x0,y0,x1,y1],
    InkList:[points.flatMap(p=>[p.x,p.y])],C:c,BS:{W:width,S:"S"},Border:[0,0,width],
    F:4,CA:opacity,AP:{N:appearance},T:PDFHexString.fromText("StudyBook BR"),
    NM:PDFString.of("studybook-"+(globalThis.crypto?.randomUUID?.()||Date.now()+"-"+Math.random())),
    SBPressure:points.map(p=>p.p),SBHighlight:!!stroke.highlight
  });
  return addAnnot(doc,page,dict);
}
function arrayNumbers(a) {
  if(!(a instanceof PDFArray))return [];
  const v=[];
  for(let i=0;i<a.size();i++){const n=a.lookup(i);if(!(n instanceof PDFNumber))return [];v.push(n.asNumber());}
  return v;
}
export function listInk(page) {
  const a=page.node.lookupMaybe(name("Annots"),PDFArray);
  if(!a)return [];
  const result=[];
  for(let i=0;i<a.size();i++){
    try{
      const d=a.lookup(i);
      if(!(d instanceof PDFDict)||d.get(name("Subtype"))?.toString()!=="/Ink")continue;
      const paths=d.lookupMaybe(name("InkList"),PDFArray);
      if(!paths)continue;
      const p=arrayNumbers(d.lookupMaybe(name("SBPressure"),PDFArray));
      const strokes=[];
      for(let j=0;j<paths.size();j++){
        const v=arrayNumbers(paths.lookup(j));
        if(v.length<2||v.length%2)continue;
        const points=[];
        for(let k=0;k<v.length;k+=2)points.push({x:v[k],y:v[k+1],p:p[k/2]??.565});
        strokes.push(points);
      }
      const border=d.lookupMaybe(name("BS"),PDFDict);
      const width=border?.lookupMaybe(name("W"),PDFNumber)?.asNumber()||arrayNumbers(d.lookupMaybe(name("Border"),PDFArray))[2]||2;
      const c=arrayNumbers(d.lookupMaybe(name("C"),PDFArray));
      const color=c.length===3?"#"+c.map(n=>Math.round(clamp(n,0,1)*255).toString(16).padStart(2,"0")).join(""):"#214ecf";
      const own=d.get(name("NM"))?.toString().includes("studybook-")||false;
      const highlight=(d.lookupMaybe(name("CA"),PDFNumber)?.asNumber()??1)<.7;
      if(strokes.length)result.push({index:i,strokes,width,color,own,highlight});
    }catch(e){ console.warn("StudyBook: anotação não reconhecida",e); }
  }
  return result;
}
function distSegment(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
  const t=len?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/len,0,1):0;
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
export function findInk(page,points,radius,ownOnly=false){
  const items=listInk(page).reverse();
  let best=null, distance=Infinity;
  for(const item of items){
    if(ownOnly&&!item.own)continue;
    for(const stroke of item.strokes) for(const p of points){
      if(stroke.length===1){const d=Math.hypot(p.x-stroke[0].x,p.y-stroke[0].y);if(d<=radius+item.width/2&&d<distance){best=item;distance=d;}}
      for(let i=1;i<stroke.length;i++){const d=distSegment(p,stroke[i-1],stroke[i]);if(d<=radius+item.width/2&&d<distance){best=item;distance=d;}}
    }
  }
  return best;
}
export function removeInk(page,index){
  const a=page.node.lookupMaybe(name("Annots"),PDFArray);
  if(a&&index>=0&&index<a.size())a.remove(index);
}
export function eraseInk(page,points,radius){
  let count=0,item;
  const samples=[];
  for(let i=0;i<points.length;i++){
    samples.push(points[i]);
    if(i){const a=points[i-1],b=points[i],n=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/Math.max(radius/2,1));for(let j=1;j<n;j++)samples.push({x:a.x+(b.x-a.x)*j/n,y:a.y+(b.y-a.y)*j/n});}
  }
  while((item=findInk(page,samples,radius))) {removeInk(page,item.index);count++;}
  return count;
}
export function moveInk(doc,page,item,dx,dy){
  if(!item?.own)return false;
  removeInk(page,item.index);
  for(const points of item.strokes)addInk(doc,page,{...item,points:points.map(p=>({...p,x:p.x+dx,y:p.y+dy}))});
  return true;
}
export async function appendPDF(target,source,index=target.getPageCount()){
  const imported=await target.copyPages(source,source.getPageIndices());
  for(const p of imported){
    target.insertPage(index++,p);
    const a=p.node.lookupMaybe(name("Annots"),PDFArray);
    if(a)for(let i=0;i<a.size();i++){const d=a.lookup(i);if(d instanceof PDFDict)d.set(name("P"),p.ref);}
  }
  return imported.length;
}
export function reorderPage(doc,from,to){
  const count=doc.getPageCount();
  if(from===to)return;
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=count||to>=count)throw Error("Página inválida.");
  const p=doc.getPage(from);
  doc.removePage(from);
  doc.insertPage(to,p);
}
export function addPaper(doc,index,kind="pautado",size=[595.28,841.89]){
  const p=doc.insertPage(index,size);
  const {width:w,height:h}=p.getSize();
  const ink=rgb(.79,.82,.87);
  if(kind==="pautado"||kind==="quadriculado"){
    for(let y=32;y<h-25;y+=22)p.drawLine({start:{x:25,y},end:{x:w-25,y},color:ink,thickness:.55});
  }
  if(kind==="quadriculado")for(let x=25;x<w-25;x+=22)p.drawLine({start:{x,y:32},end:{x,y:h-25},color:ink,thickness:.55});
  if(kind==="pontilhado")for(let x=25;x<w-25;x+=22)for(let y=32;y<h-25;y+=22)p.drawCircle({x,y,size:.7,color:ink});
  return p;
}
export async function addTextNote(doc,page,{x,y,text,color,size}){
  const lines=String(text).slice(0,1500).split(/\r?\n/).slice(0,30).flatMap(line=>line.match(/.{1,75}/gu)||[""]);
  const font=await doc.embedFont(StandardFonts.Helvetica);
  size=clamp(size||12,8,48);
  const c=colorRGB(color);
  const safe=lines.map(line=>Array.from(line).map(ch=>{try{font.encodeText(ch);return ch;}catch{return "?";}}).join(""));
  const w=Math.max(20,...safe.map(line=>font.widthOfTextAtSize(line,size)))+8;
  const h=lines.length*size*1.3+8;
  const ops="q "+nums(c)+" rg BT /F0 "+fmt(size)+" Tf "+safe.map((line,i)=>"1 0 0 1 4 "+fmt(h-4-size-i*size*1.3)+" Tm "+font.encodeText(line).toString()+" Tj").join(" ")+" ET Q";
  const ctx=doc.context;
  const ap=ctx.register(ctx.flateStream(ops,{Type:"XObject",Subtype:"Form",BBox:[0,0,w,h],Resources:{Font:{F0:font.ref}}}));
  return addAnnot(doc,page,ctx.obj({Type:"Annot",Subtype:"FreeText",P:page.ref,Rect:[x,y-h,x+w,y],Contents:PDFHexString.fromText(text),DA:PDFString.of("/Helv "+size+" Tf "+nums(c)+" rg"),C:c,F:4,Border:[0,0,0],AP:{N:ap},T:PDFHexString.fromText("StudyBook BR")}));
}
export { PDFDocument };
